package account

import (
	"context"
	"fmt"
	"math/big"
	"sort"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// The position history: every position the account has taken back to flat,
// read from the archive.
//
// Hyperliquid keeps no list of closed positions; its info endpoint has fills,
// orders and funding, and nothing between. What it does give is the one fact
// a position history needs, on every fill: startPosition, the size of the
// position before that fill. The archive keeps it beside each trade, so where
// a position starts and stops is read off the fills and never inferred, and
// what is worked out here is only arithmetic on the venue's own numbers.
//
// Read from the archive rather than the venue so that opening the tab costs
// the exchange nothing. A position is made of fills that can be weeks apart,
// and asking the venue for all of them on every look spent most of a minute's
// request weight for the whole box on one heavy account. The archive is
// brought up to date by the same passes as the other two history tabs.
//
// The rules, which are the account's own:
//
//   - One position per market. Buying 50 and then 50 more is one position of
//     100, at the average of the two prices weighted by size.
//   - Selling part of it is a partial close. The position stays open, and
//     stays off this list, until it is back at zero.
//   - A fill that goes through zero, long 100 and a sale of 150, closes the
//     long and opens a short of 50 at the same price. Its fee is shared
//     between the two by size; its closed PnL is all the long's.
//   - A position whose opening fill is not on file, because it is older than
//     anything the venue still keeps, or whose fills disagree with each other
//     about its size, is left out rather than shown with an entry made from
//     part of it.

// positionArchive is the part of the archive the position history reads and
// the funding pass writes. The store has it; a venue without positions does
// not need it.
type positionArchive interface {
	PositionTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue, to int64) ([]domain.TradeRecord, error)
	SaveHistoryFunding(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.FundingPayment) error
	HistoryFunding(ctx context.Context, userID uuid.UUID, venue domain.Venue, from, to int64) ([]domain.FundingPayment, error)
}

// fundingReads is the venue's reading of the account's funding payments.
type fundingReads interface {
	FundingHistory(ctx context.Context, from, to int64) ([]domain.FundingPayment, error)
}

// syncFunding brings the archived funding up to now, account wide, from where
// the last read ended. Nothing to do on a venue or an archive without it.
func (a *Account) syncFunding(ctx context.Context, cov store.Coverage, now, floor int64) error {
	pa, ok := a.archive.(positionArchive)
	if !ok {
		return nil
	}
	fr, ok := a.reads.(fundingReads)
	if !ok {
		return nil
	}
	uid, v := a.key.UserID, a.key.Venue
	fc, fok := cov.Get(store.CoverFunding, "")
	start := readStart(fc, fok, floor)
	rows, err := fr.FundingHistory(ctx, start, now)
	if err != nil {
		return fmt.Errorf("funding: %w", err)
	}
	if err := pa.SaveHistoryFunding(ctx, uid, v, rows); err != nil {
		return err
	}
	return a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverFunding, "", nextSpan(fc, fok, start, now))
}

// PositionsPage is every position taken back to flat in [from, to], newest
// first, on one market or, with sym empty, on all of them.
//
// One page, all of it: a position is many fills, and a range holds far fewer
// positions than trades. Covered is the span the trades on file are complete
// for, as on the trade history, since the positions are made of them; the
// markets are those with a position closed in the range.
func (a *Account) PositionsPage(ctx context.Context, from, to int64, sym domain.Symbol, _ string) (HistoryPage[domain.PositionRecord], error) {
	page := HistoryPage[domain.PositionRecord]{Rows: []domain.PositionRecord{}, Notices: []Notice{}, Symbols: []domain.Symbol{}}
	pa, ok := a.archive.(positionArchive)
	if !ok || a.reads == nil {
		return page, ErrNoHistory
	}
	span, notices, _, ok, err := a.historySpan(ctx, store.CoverTrades, from, to, "")
	if err != nil {
		return page, err
	}
	page.Notices = notices
	if !ok {
		return page, nil
	}
	page.Covered = &span

	uid, v := a.key.UserID, a.key.Venue
	trades, err := pa.PositionTrades(ctx, uid, v, span.To)
	if err != nil {
		return page, err
	}
	all, err := closedPositions(trades, nil)
	if err != nil {
		return page, err
	}
	in := inRange(all, span.From, span.To)
	if len(in) == 0 {
		return page, nil
	}
	earliest := in[0].OpenedMS
	for _, p := range in {
		earliest = min(earliest, p.OpenedMS)
	}
	funding, err := pa.HistoryFunding(ctx, uid, v, earliest, span.To)
	if err != nil {
		return page, err
	}
	all, err = closedPositions(trades, funding)
	if err != nil {
		return page, err
	}
	seen := map[domain.Symbol]bool{}
	for _, p := range inRange(all, span.From, span.To) {
		if !seen[p.Symbol] {
			seen[p.Symbol] = true
			page.Symbols = append(page.Symbols, p.Symbol)
		}
		if sym == "" || p.Symbol == sym {
			page.Rows = append(page.Rows, p)
		}
	}
	sort.SliceStable(page.Rows, func(i, j int) bool { return page.Rows[i].ClosedMS > page.Rows[j].ClosedMS })
	sort.Slice(page.Symbols, func(i, j int) bool { return page.Symbols[i] < page.Symbols[j] })
	return page, nil
}

func inRange(ps []domain.PositionRecord, from, to int64) []domain.PositionRecord {
	var out []domain.PositionRecord
	for _, p := range ps {
		if p.ClosedMS >= from && p.ClosedMS <= to {
			out = append(out, p)
		}
	}
	return out
}

// positionBuild is a position while its fills are being read.
type positionBuild struct {
	symbol domain.Symbol
	long   bool
	size   *big.Rat // signed, as the start position is
	known  bool     // false when its opening, or one of its fills, is missing

	opened, closed int64
	openQty        *big.Rat
	openNotional   *big.Rat
	closeQty       *big.Rat
	closeNotional  *big.Rat
	maxQty         *big.Rat
	pnl, fees      *big.Rat
	fills          int
	lastID         string
	// places is the most decimal places any of its prices was quoted to, so
	// the averages are written to the precision the market trades in.
	places int
}

func newBuild(sym domain.Symbol, size *big.Rat, at int64, known bool) *positionBuild {
	return &positionBuild{
		symbol: sym, long: size.Sign() > 0, size: new(big.Rat).Set(size), known: known, opened: at,
		openQty: new(big.Rat), openNotional: new(big.Rat),
		closeQty: new(big.Rat), closeNotional: new(big.Rat),
		maxQty: new(big.Rat), pnl: new(big.Rat), fees: new(big.Rat),
	}
}

func (b *positionBuild) quoted(px string) {
	if i := strings.IndexByte(px, '.'); i >= 0 && len(px)-i-1 > b.places {
		b.places = len(px) - i - 1
	}
}

func (b *positionBuild) put(qty, px, fee *big.Rat) {
	b.openQty.Add(b.openQty, qty)
	b.openNotional.Add(b.openNotional, new(big.Rat).Mul(qty, px))
	b.fees.Add(b.fees, fee)
}

func (b *positionBuild) take(qty, px, fee, pnl *big.Rat) {
	b.closeQty.Add(b.closeQty, qty)
	b.closeNotional.Add(b.closeNotional, new(big.Rat).Mul(qty, px))
	b.fees.Add(b.fees, fee)
	b.pnl.Add(b.pnl, pnl)
}

func (b *positionBuild) reach(size *big.Rat) {
	if abs := new(big.Rat).Abs(size); b.maxQty.Cmp(abs) < 0 {
		b.maxQty.Set(abs)
	}
}

// closedPositions reads every position the trades took back to flat, oldest
// first. The trades must be oldest first. Funding is matched to each position
// by market and by time, a payment at the moment of opening excluded and one
// at the moment of closing included, as funding is paid on what was held.
func closedPositions(trades []domain.TradeRecord, funding []domain.FundingPayment) ([]domain.PositionRecord, error) {
	trades = chainInstants(trades)
	open := map[domain.Symbol]*positionBuild{}
	var done []*positionBuild
	for _, t := range trades {
		// A trade read before the archive kept start positions: nothing can
		// be said about the position it belongs to, nor about the one it was
		// building, until a trade that states one comes along.
		if strings.TrimSpace(t.StartPosition) == "" {
			if cur := open[t.Symbol]; cur != nil {
				cur.known = false
			}
			delete(open, t.Symbol)
			continue
		}
		start, err := decimal("start position", t.StartPosition)
		if err != nil {
			return nil, fmt.Errorf("trade %s: %w", t.ID, err)
		}
		sz, err := decimal("size", t.Qty)
		if err != nil {
			return nil, fmt.Errorf("trade %s: %w", t.ID, err)
		}
		px, err := decimal("price", t.Price)
		if err != nil {
			return nil, fmt.Errorf("trade %s: %w", t.ID, err)
		}
		fee, err := decimal("fee", t.Commission)
		if err != nil {
			return nil, fmt.Errorf("trade %s: %w", t.ID, err)
		}
		pnl, err := decimal("realized pnl", t.RealizedPnL)
		if err != nil {
			return nil, fmt.Errorf("trade %s: %w", t.ID, err)
		}
		signed := new(big.Rat).Set(sz)
		if t.Side == domain.Sell {
			signed.Neg(signed)
		}
		after := new(big.Rat).Add(start, signed)

		cur := open[t.Symbol]
		// The venue's size and ours disagree, which is a trade missing from
		// the archive. Whatever was being built cannot be trusted, and the
		// venue's figure is the one to carry on from.
		if cur != nil && cur.size.Cmp(start) != 0 {
			cur.known = false
			cur.size.Set(start)
		}
		if cur == nil && start.Sign() != 0 {
			cur = newBuild(t.Symbol, start, t.AtMS, false)
			open[t.Symbol] = cur
		}

		switch {
		case start.Sign() == 0:
			// From flat: a new position.
			if after.Sign() == 0 {
				continue
			}
			cur = newBuild(t.Symbol, after, t.AtMS, true)
			open[t.Symbol] = cur
			cur.put(sz, px, fee)
		case after.Sign() == start.Sign() && new(big.Rat).Abs(after).Cmp(new(big.Rat).Abs(start)) > 0:
			// More of the same.
			cur.put(sz, px, fee)
		case after.Sign() == 0 || after.Sign() == start.Sign():
			// Part or all of it taken off.
			cur.take(sz, px, fee, pnl)
		default:
			// Through zero: the old side ends here and the new one begins.
			closing := new(big.Rat).Abs(start)
			opening := new(big.Rat).Abs(after)
			feeClose := new(big.Rat).Mul(fee, new(big.Rat).Quo(closing, sz))
			cur.take(closing, px, feeClose, pnl)
			cur.quoted(t.Price)
			cur.fills++
			cur.lastID = t.ID
			cur.closed = t.AtMS
			done = append(done, cur)
			next := newBuild(t.Symbol, after, t.AtMS, true)
			next.put(opening, px, new(big.Rat).Sub(fee, feeClose))
			next.quoted(t.Price)
			next.fills, next.lastID = 1, t.ID
			next.reach(after)
			open[t.Symbol] = next
			continue
		}

		cur.quoted(t.Price)
		cur.fills++
		cur.lastID = t.ID
		cur.size.Set(after)
		cur.reach(after)
		if after.Sign() == 0 {
			cur.closed = t.AtMS
			done = append(done, cur)
			delete(open, t.Symbol)
		}
	}

	out := make([]domain.PositionRecord, 0, len(done))
	for _, b := range done {
		if !b.known || b.openQty.Sign() == 0 || b.closeQty.Sign() == 0 {
			continue
		}
		paid := new(big.Rat)
		for _, f := range funding {
			if f.Symbol != b.symbol || f.AtMS <= b.opened || f.AtMS > b.closed {
				continue
			}
			v, err := decimal("funding", f.Amount)
			if err != nil {
				return nil, fmt.Errorf("funding at %d: %w", f.AtMS, err)
			}
			paid.Add(paid, v)
		}
		realized := new(big.Rat).Sub(b.pnl, b.fees)
		realized.Add(realized, paid)
		side := "short"
		if b.long {
			side = "long"
		}
		out = append(out, domain.PositionRecord{
			ID:       b.lastID,
			Symbol:   b.symbol,
			Side:     side,
			OpenedMS: b.opened,
			ClosedMS: b.closed,
			// Two places past the finest price quoted: exact to anything the
			// venue printed, without a tail of repeating digits.
			EntryPrice:  decimalText(new(big.Rat).Quo(b.openNotional, b.openQty), b.places+2),
			ClosePrice:  decimalText(new(big.Rat).Quo(b.closeNotional, b.closeQty), b.places+2),
			ClosedQty:   decimalText(b.closeQty, 18),
			MaxQty:      decimalText(b.maxQty, 18),
			ClosingPnL:  decimalText(b.pnl, 18),
			Fees:        decimalText(b.fees, 18),
			Funding:     decimalText(paid, 18),
			RealizedPnL: decimalText(realized, 18),
			Fills:       b.fills,
		})
	}
	return out, nil
}

// decimal reads one of the venue's decimal strings exactly. Empty is zero, the
// way the archive writes a figure the venue left out.
func decimal(field, s string) (*big.Rat, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return new(big.Rat), nil
	}
	r, ok := new(big.Rat).SetString(s)
	if !ok || strings.ContainsAny(s, "eE/") {
		return nil, fmt.Errorf("%s %q is not a decimal", field, s)
	}
	return r, nil
}

// decimalText writes an exact decimal to at most places, trailing zeros off.
func decimalText(r *big.Rat, places int) string {
	s := r.FloatString(places)
	if strings.Contains(s, ".") {
		s = strings.TrimRight(strings.TrimRight(s, "0"), ".")
	}
	if s == "-0" {
		s = "0"
	}
	return s
}

// chainInstants puts the fills one market had in one millisecond in the order
// their sizes follow from each other: each one's start position is where the
// one before it left the position.
//
// The archive orders a millisecond's fills by trade id, which is the order
// they happened in only where the venue's ids count up. Propr's are random, so
// one order filled in two parts could come back second part first, the sizes
// did not add up, and the position was left out as one with a fill missing.
//
// A millisecond whose fills do not form one chain, or that has a fill with no
// start position, is left as it was.
func chainInstants(trades []domain.TradeRecord) []domain.TradeRecord {
	out := make([]domain.TradeRecord, 0, len(trades))
	for i := 0; i < len(trades); {
		j := i + 1
		for j < len(trades) && trades[j].AtMS == trades[i].AtMS && trades[j].Symbol == trades[i].Symbol {
			j++
		}
		out = append(out, chained(trades[i:j])...)
		i = j
	}
	return out
}

// chained is one millisecond's fills on one market, in chain order, or as they
// came when they do not make one.
func chained(group []domain.TradeRecord) []domain.TradeRecord {
	if len(group) < 2 {
		return group
	}
	starts := make([]*big.Rat, len(group))
	afters := make([]*big.Rat, len(group))
	for i, t := range group {
		if strings.TrimSpace(t.StartPosition) == "" {
			return group
		}
		start, err := decimal("start position", t.StartPosition)
		if err != nil {
			return group
		}
		sz, err := decimal("size", t.Qty)
		if err != nil {
			return group
		}
		if t.Side == domain.Sell {
			sz.Neg(sz)
		}
		starts[i], afters[i] = start, new(big.Rat).Add(start, sz)
	}
	// The head is the fill no other one in the millisecond leads to.
	head := -1
	for i := range group {
		led := false
		for k := range group {
			if k != i && afters[k].Cmp(starts[i]) == 0 {
				led = true
				break
			}
		}
		if !led {
			head = i
			break
		}
	}
	if head < 0 {
		return group
	}
	used := make([]bool, len(group))
	order := []int{head}
	used[head] = true
	for len(order) < len(group) {
		at := afters[order[len(order)-1]]
		next := -1
		for k := range group {
			if !used[k] && starts[k].Cmp(at) == 0 {
				next = k
				break
			}
		}
		if next < 0 {
			return group
		}
		used[next] = true
		order = append(order, next)
	}
	out := make([]domain.TradeRecord, len(group))
	for i, k := range order {
		out[i] = group[k]
	}
	return out
}
