package account

import (
	"context"
	"errors"
	"fmt"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// The archive behind the order and trade history tabs.
//
// The exchange is the source and the archive is a copy of it. A pass reads
// every market the account has touched, from where the last pass stopped up
// to now, and records how far it got. A tab then shows a range only where
// every market was read across it, and says in words where that is not so.
//
// The pass runs on the account's own reconcile loop, which the background
// sweep keeps alive for every connected key whether or not anybody has a tab
// open. So a person away for months comes back to a complete history, as long
// as their key kept working: the exchange keeps three months, and the archive
// keeps what was read before the three months ran out.

// historyRetention is how far back the exchange can be asked.
//
// The default for a venue that states none: three months of trades and income,
// and order history no older than 90 days. Past the edge the trade and income
// endpoints do not refuse, they return nothing, which reads exactly like an
// account that did not trade. So the edge is taken as 89 days, the shortest
// that three calendar months can be, rather than trusted to fail loudly.
const historyRetention = 89 * 24 * time.Hour

// unfilledKept is the default for how long a venue keeps an ordinary order that
// was cancelled or expired without a fill: three days, then it is deleted.
// An hour off it, so a read that lands at the edge does not claim a span the
// exchange was deleting while it was being read.
const unfilledKept = 3*24*time.Hour - time.Hour

// historyEvery is how often the archive is brought up to date in the
// background. Well inside unfilledKept, so no cancelled order is deleted by the
// exchange before a pass has read it.
const historyEvery = 6 * time.Hour

// historyRetry is how soon a failed pass is tried again.
const historyRetry = 5 * time.Minute

// overlapMS is how far each read reaches back over the last. The venue's
// clock and ours are not the same clock.
const overlapMS = 1000

// historyReads is what a pass asks the exchange. An exchange.Trader.
type historyReads interface {
	HistorySupported() bool
	// HistoryLimits is how far back the venue keeps records and how long it
	// keeps an order that never filled, zero for the defaults above.
	HistoryLimits() (retention, unfilled time.Duration)
	IncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error)
	TradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error)
	OrderHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error)
	OrderRecordByID(ctx context.Context, kind domain.OrderKind, sym domain.Symbol, id string) (domain.OrderRecord, bool, error)
	MyTrades(ctx context.Context, sym domain.Symbol, sinceMS int64) ([]domain.Fill, error)
	// Listed reports whether the venue still lists a market. See markDelisted.
	Listed(ctx context.Context, sym domain.Symbol) bool
}

// archive is where a pass writes. *store.Store.
type archive interface {
	SaveHistoryTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.TradeRecord) error
	SaveHistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.OrderRecord) error
	SettleHistoryOrder(ctx context.Context, userID uuid.UUID, venue domain.Venue, sym domain.Symbol, orderID, status string, atMS int64) error
	MarkHistoryOrderGone(ctx context.Context, userID uuid.UUID, venue domain.Venue, k store.OrderKey) error
	OpenHistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]store.OrderKey, error)
	NoteHistorySymbols(ctx context.Context, userID uuid.UUID, venue domain.Venue, syms []domain.Symbol, atMS int64) error
	HistorySymbols(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]domain.Symbol, error)
	HistoryCoverage(ctx context.Context, userID uuid.UUID, venue domain.Venue) (store.Coverage, error)
	SetHistoryCoverage(ctx context.Context, userID uuid.UUID, venue domain.Venue, kind string, sym domain.Symbol, iv store.Interval) error
	HistoryTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue, sym domain.Symbol, from, to int64, after store.HistoryCursor, limit int) ([]domain.TradeRecord, error)
	HistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, sym domain.Symbol, from, to int64, after store.HistoryCursor, limit int) ([]domain.OrderRecord, error)
}

var _ archive = (*store.Store)(nil)

// historyState is an account's side of the archive: one pass at a time, and
// when the last one ran.
type historyState struct {
	mu      sync.Mutex
	running chan struct{} // closed when the pass under way ends; nil when none is
	lastErr error         // how the last pass ended
	next    time.Time     // when the background may run the next one

	seenMu sync.Mutex
	seen   map[domain.Symbol]bool // markets already written to history_symbols

	// Markets the venue has delisted and will no longer answer for. See
	// markDelisted.
	deadMu sync.Mutex
	dead   map[domain.Symbol]bool
}

// historyPassLimit bounds one pass that nothing else is bounding. A first
// backfill waits on the request budget for minutes; this is a guard against a
// pass that never ends, not a schedule.
const historyPassLimit = 15 * time.Minute

// readStart is where a read picks up from.
//
// From the end of what is on file, reaching back a second, if that end is
// still inside what the exchange keeps. Otherwise from the oldest the exchange
// keeps: the span on file cannot be continued, and a new one begins.
func readStart(prev store.Interval, ok bool, floor int64) int64 {
	if ok && prev.To >= floor {
		if s := prev.To - overlapMS; s > floor {
			return s
		}
	}
	return floor
}

// nextSpan is the span on file after a read of [from, to] succeeded.
//
// The old span grows only when the read joins it. A read that starts after the
// old span ended leaves a gap nobody read, and a span with a gap in it is not a
// span that can be called complete, so the new one starts again at the read.
func nextSpan(prev store.Interval, ok bool, from, to int64) store.Interval {
	if ok && prev.To+1 >= from && prev.From <= from {
		if to < prev.To {
			to = prev.To
		}
		return store.Interval{From: prev.From, To: to}
	}
	return store.Interval{From: from, To: to}
}

// accountSpan is the span over which every market was read in full.
//
// The markets are found through the income history, so its span bounds the
// answer too: a market that first traded after the income was last read is not
// known to exist yet. Any market with nothing on file means nothing is
// complete, and the answer is false.
func accountSpan(cov store.Coverage, kind string, syms []domain.Symbol) (store.Interval, bool) {
	span, ok := cov.Get(store.CoverIncome, "")
	if !ok {
		return store.Interval{}, false
	}
	for _, s := range syms {
		iv, ok := cov.Get(kind, s)
		if !ok {
			return store.Interval{}, false
		}
		if iv.From > span.From {
			span.From = iv.From
		}
		if iv.To < span.To {
			span.To = iv.To
		}
	}
	if span.To < span.From {
		return store.Interval{}, false
	}
	return span, true
}

// kickHistory starts a background pass if one is due.
//
// On its own goroutine, because a first backfill spends minutes waiting on the
// request budget, and the reconcile loop that calls this is what keeps the
// balance and the positions current.
func (a *Account) kickHistory(ctx context.Context) {
	if a.archive == nil || a.reads == nil || !a.reads.HistorySupported() {
		return
	}
	a.hist.mu.Lock()
	due := a.hist.running == nil && !time.Now().Before(a.hist.next)
	a.hist.mu.Unlock()
	// Nobody is waiting on this pass, so on a venue with a shared request
	// budget it goes after the charts and the orders. A pass a tab asks for,
	// RefreshHistory and SyncHistory, goes at the charts' priority, because
	// somebody is looking at the table it fills. See exchange.Background.
	if due {
		a.startPass(exchange.Background(ctx))
	}
}

// startPass runs a pass unless one is already running, and returns the
// channel that closes when whichever pass is running ends.
//
// The pass does not belong to whoever asked for it. A tab that asks and stops
// waiting after a few seconds used to take the pass down with it, which left
// the markets read last, alphabetically, minutes behind the rest on every
// view, and the tab saying it was still reading them. It runs to its end now,
// bounded only by the account's own life and historyPassLimit.
func (a *Account) startPass(ctx context.Context) <-chan struct{} {
	a.hist.mu.Lock()
	defer a.hist.mu.Unlock()
	if a.hist.running != nil {
		return a.hist.running
	}
	done := make(chan struct{})
	a.hist.running = done
	go func() {
		pctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), historyPassLimit)
		defer cancel()
		err := a.syncHistoryPass(pctx)
		if err != nil && pctx.Err() == nil {
			a.log.Warn("history pass", "err", err)
		}
		a.hist.mu.Lock()
		a.hist.lastErr = err
		a.hist.running = nil
		if err != nil {
			a.hist.next = time.Now().Add(historyRetry)
		} else {
			a.hist.next = time.Now().Add(historyEvery)
		}
		a.hist.mu.Unlock()
		close(done)
	}()
	return done
}

// RefreshHistory starts bringing the archive up to date and returns at once.
//
// What a tab calls. It is answered from the archive as it stands, which is a
// copy as of a stated moment, and pending says a newer copy is being read, so
// the tab can ask again when it lands. Waiting here instead made every range
// switch a few seconds of venue round trips for rows the archive already
// held.
//
// failed is how the last finished pass ended, so a tab can say the exchange
// could not be reached rather than present an old copy as current.
func (a *Account) RefreshHistory(ctx context.Context, fresh time.Duration) (pending bool, failed error, err error) {
	if a.archive == nil || a.reads == nil || !a.reads.HistorySupported() {
		return false, nil, ErrNoHistory
	}
	a.hist.mu.Lock()
	running, last := a.hist.running != nil, a.hist.lastErr
	a.hist.mu.Unlock()
	if running {
		return true, last, nil
	}
	current, err := a.historyCurrent(ctx, fresh)
	if err != nil {
		return false, last, err
	}
	if current {
		return false, last, nil
	}
	a.startPass(ctx)
	return true, last, nil
}

// historyCurrent reports whether every market was read within fresh.
func (a *Account) historyCurrent(ctx context.Context, fresh time.Duration) (bool, error) {
	cov, err := a.archive.HistoryCoverage(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return false, err
	}
	syms, err := a.archive.HistorySymbols(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return false, err
	}
	syms = a.readable(syms)
	for _, kind := range []string{store.CoverTrades, store.CoverOrders} {
		span, whole := accountSpan(cov, kind, syms)
		if !whole || time.Since(time.UnixMilli(span.To)) >= fresh {
			return false, nil
		}
	}
	return true, nil
}

// SyncHistory brings the archive up to date and waits for it.
//
// The blocking form of RefreshHistory, for callers that need the pass done
// before they read: the tests, and anything run by hand.
//
// fresh is how old the archive may be and still be served as it is. A pass
// already running is joined rather than doubled. If the context runs out
// first, the pass carries on without it, and the tab is served what was read
// so far.
func (a *Account) SyncHistory(ctx context.Context, fresh time.Duration) error {
	if a.archive == nil || a.reads == nil || !a.reads.HistorySupported() {
		return ErrNoHistory
	}
	if current, err := a.historyCurrent(ctx, fresh); err != nil || current {
		return err
	}
	done := a.startPass(ctx)
	select {
	case <-done:
		a.hist.mu.Lock()
		err := a.hist.lastErr
		a.hist.mu.Unlock()
		return err
	case <-ctx.Done():
		return ctx.Err()
	}
}

// ErrNoHistory means this account's venue has no history reader.
var ErrNoHistory = errors.New("order and trade history are not available for this exchange yet")

// syncHistoryPass is one pass. Only startPass calls it, so only one runs.
//
// Each market's progress is written as soon as that market is read, so a pass
// cut short by its context or by the budget keeps what it did, and the next
// one continues from there rather than from the start.
func (a *Account) syncHistoryPass(ctx context.Context) error {
	now := time.Now().UnixMilli()
	retention, _ := a.limits()
	floor := now - retention.Milliseconds()
	uid, v := a.key.UserID, a.key.Venue

	cov, err := a.archive.HistoryCoverage(ctx, uid, v)
	if err != nil {
		return err
	}

	// The markets first, from the income history.
	inc, ok := cov.Get(store.CoverIncome, "")
	start := readStart(inc, ok, floor)
	found, err := a.reads.IncomeSymbols(ctx, start, now)
	if err != nil {
		return err
	}
	found = append(found, a.liveSymbols()...)
	if err := a.archive.NoteHistorySymbols(ctx, uid, v, found, now); err != nil {
		return err
	}
	if err := a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverIncome, "", nextSpan(inc, ok, start, now)); err != nil {
		return err
	}

	// The funding, account wide, for the position history. A failure here is
	// one more thing the pass says it could not read, not a reason to stop.
	var failed []string
	if err := a.syncFunding(ctx, cov, now, floor); err != nil {
		if ctx.Err() != nil {
			return ctx.Err()
		}
		failed = append(failed, err.Error())
	}

	syms, err := a.archive.HistorySymbols(ctx, uid, v)
	if err != nil {
		return err
	}
	syms = a.readable(syms)
	stalestFirst(cov, syms)
	for _, sym := range syms {
		if err := a.syncSymbol(ctx, cov, sym, now, floor); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			// A market the venue no longer lists refuses every read, and would
			// fail every pass after this one for good. It can have no new
			// trades or orders, so it leaves the reading, and what was archived
			// of it stays.
			if !a.reads.Listed(ctx, sym) {
				a.markDelisted(sym)
				a.log.Info("history: market no longer listed, no longer read", "symbol", sym)
				continue
			}
			failed = append(failed, fmt.Sprintf("%s: %v", sym, err))
		}
	}
	if err := a.refreshOpenHistory(ctx); err != nil {
		failed = append(failed, err.Error())
	}
	if len(failed) > 0 {
		return fmt.Errorf("%d of %d markets not read: %s", len(failed), len(syms), strings.Join(failed, "; "))
	}
	return nil
}

func (a *Account) syncSymbol(ctx context.Context, cov store.Coverage, sym domain.Symbol, now, floor int64) error {
	uid, v := a.key.UserID, a.key.Venue

	tc, tok := cov.Get(store.CoverTrades, sym)
	ts := readStart(tc, tok, floor)
	// A market archived before the archive kept each fill's start position
	// is read again over the whole span on file, once, which fills it in.
	// The position history cannot place a position without it.
	if _, started := cov.Get(store.CoverStarts, sym); tok && !started {
		ts = max(tc.From, floor)
	}
	trades, err := a.reads.TradeHistory(ctx, sym, ts, now)
	if err != nil {
		return err
	}
	if err := a.archive.SaveHistoryTrades(ctx, uid, v, trades); err != nil {
		return err
	}
	tspan := nextSpan(tc, tok, ts, now)
	if err := a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverTrades, sym, tspan); err != nil {
		return err
	}
	if err := a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverStarts, sym, tspan); err != nil {
		return err
	}

	oc, ook := cov.Get(store.CoverOrders, sym)
	ostart := readStart(oc, ook, floor)
	orders, err := a.reads.OrderHistory(ctx, sym, ostart, now)
	if err != nil {
		return err
	}
	if err := a.archive.SaveHistoryOrders(ctx, uid, v, orders); err != nil {
		return err
	}
	if err := a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverOrders, sym, nextSpan(oc, ook, ostart, now)); err != nil {
		return err
	}

	// The same read, and the part of it that could still see an order
	// cancelled without a fill: anything made more than three days ago that
	// ended that way had already been deleted.
	uc, uok := cov.Get(store.CoverOrdersUnfilled, sym)
	us := ostart
	_, kept := a.limits()
	if edge := now - kept.Milliseconds(); us < edge {
		us = edge
	}
	return a.archive.SetHistoryCoverage(ctx, uid, v, store.CoverOrdersUnfilled, sym, nextSpan(uc, uok, us, now))
}

// refreshOpenHistory asks again about archived orders last seen open.
//
// A read only returns orders made inside it, so an order made in one pass and
// finished before the next would otherwise stay open in the archive forever.
func (a *Account) refreshOpenHistory(ctx context.Context) error {
	uid, v := a.key.UserID, a.key.Venue
	open, err := a.archive.OpenHistoryOrders(ctx, uid, v)
	if err != nil {
		return err
	}
	live := a.liveOrderIDs()
	for _, k := range open {
		// Still resting, so still open, and nothing to ask.
		if live[k.ID] {
			continue
		}
		o, found, err := a.reads.OrderRecordByID(ctx, k.Kind, k.Symbol, k.ID)
		if err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			// One order that cannot be asked about stays open in the archive,
			// which keeps it off the history rather than showing it wrong. It
			// is no reason to call the whole pass failed: that put "the exchange
			// could not be reached" over a history that was otherwise current.
			a.log.Warn("history: asking about an order again", "order", k.ID, "symbol", k.Symbol, "err", err)
			continue
		}
		if !found {
			if err := a.archive.MarkHistoryOrderGone(ctx, uid, v, k); err != nil {
				return err
			}
			continue
		}
		if err := a.archive.SaveHistoryOrders(ctx, uid, v, []domain.OrderRecord{o}); err != nil {
			return err
		}
	}
	return nil
}

// limits is the venue's retention, with the defaults above where the venue has
// none of its own to give.
func (a *Account) limits() (retention, unfilled time.Duration) {
	retention, unfilled = a.reads.HistoryLimits()
	if retention <= 0 {
		retention = historyRetention
	}
	if unfilled <= 0 {
		unfilled = unfilledKept
	}
	return retention, unfilled
}

// markDelisted records a market the venue no longer lists.
//
// In memory only. After a restart the first pass asks once, is refused, and
// learns it again, which costs one call and keeps a delisting that the venue
// reverses from sticking here.
func (a *Account) markDelisted(sym domain.Symbol) {
	a.hist.deadMu.Lock()
	defer a.hist.deadMu.Unlock()
	if a.hist.dead == nil {
		a.hist.dead = map[domain.Symbol]bool{}
	}
	a.hist.dead[sym] = true
}

// readable is the markets on file less the delisted ones, which is the set a
// range has to be read across to be complete.
func (a *Account) readable(syms []domain.Symbol) []domain.Symbol {
	a.hist.deadMu.Lock()
	defer a.hist.deadMu.Unlock()
	if len(a.hist.dead) == 0 {
		return syms
	}
	out := make([]domain.Symbol, 0, len(syms))
	for _, s := range syms {
		if !a.hist.dead[s] {
			out = append(out, s)
		}
	}
	return out
}

// liveSymbols is every market with something open on it right now.
func (a *Account) liveSymbols() []domain.Symbol {
	a.mu.RLock()
	defer a.mu.RUnlock()
	var out []domain.Symbol
	for s := range a.positions {
		out = append(out, s)
	}
	for _, o := range a.orders {
		out = append(out, o.Symbol)
	}
	return out
}

func (a *Account) liveOrderIDs() map[string]bool {
	a.mu.RLock()
	defer a.mu.RUnlock()
	out := make(map[string]bool, len(a.orders))
	for _, o := range a.orders {
		if o.VenueOrderID != "" {
			out[o.VenueOrderID] = true
		}
	}
	return out
}

// noteStreamed records what the private stream says that the archive needs.
//
// Two things. The market, because a market the account has touched is one the
// history has to read, and the stream is the only witness to an order placed in
// the exchange's own app on a market that never traded. And the end of an
// ordinary order that was cancelled or expired, because the exchange may delete
// it before the next read and the stream is then the only record of which.
func (a *Account) noteStreamed(ctx context.Context, e domain.AccountEvent) {
	if a.archive == nil {
		return
	}
	var sym domain.Symbol
	switch {
	case e.Order != nil:
		sym = e.Order.Symbol
	case e.Fill != nil:
		sym = e.Fill.Symbol
	}
	if sym != "" {
		a.hist.seenMu.Lock()
		if a.hist.seen == nil {
			a.hist.seen = map[domain.Symbol]bool{}
		}
		fresh := !a.hist.seen[sym]
		a.hist.seen[sym] = true
		a.hist.seenMu.Unlock()
		if fresh {
			if err := a.archive.NoteHistorySymbols(ctx, a.key.UserID, a.key.Venue, []domain.Symbol{sym}, time.Now().UnixMilli()); err != nil {
				a.log.Warn("noting a market for the history", "err", err)
			}
		}
	}
	if e.Order == nil || e.Order.VenueOrderID == "" {
		return
	}
	// Only an order that ended with nothing filled. One that part filled is
	// kept by the exchange for ninety days, and the next read brings its fill
	// and its average price with its status; settling it here would mark it
	// final with the fill the archive last saw, which is often none, and the
	// final flag then keeps the read from correcting it.
	if e.Order.FilledQty > 0 {
		return
	}
	word := ""
	switch e.Order.Status {
	case domain.StatusCanceled:
		word = "CANCELED"
	case domain.StatusExpired:
		// The tabs show every expiry as Expired.
		word = "EXPIRED"
	}
	if word == "" {
		return
	}
	at := e.AtMS
	if at == 0 {
		at = time.Now().UnixMilli()
	}
	if err := a.archive.SettleHistoryOrder(ctx, a.key.UserID, a.key.Venue, e.Order.Symbol, e.Order.VenueOrderID, word, at); err != nil {
		a.log.Warn("settling an order in the history", "err", err)
	}
}

// --- serving a tab -----------------------------------------------------------

// HistoryPageSize is how many rows one page of a tab carries.
const HistoryPageSize = 200

// Notice is one thing a tab must say about the range it is showing.
//
// A code and a time rather than a sentence: the browser writes the sentence,
// with the date in the reader's own time zone.
type Notice struct {
	Code string `json:"code"`
	AtMS int64  `json:"at_ms,omitempty"`
	// Venue is the exchange the notice is about, on a list that covers more
	// than one.
	Venue domain.Venue `json:"venue,omitempty"`
}

const (
	// Nothing before AtMS can be shown: the exchange no longer has it and
	// the archive did not read it in time.
	NoticeShownFrom = "shown_from"
	// Records after AtMS are still being read.
	NoticeReadTo = "read_to"
	// The first read has not finished, so nothing can be called complete.
	NoticeReading = "reading"
	// The exchange could not be read just now. What was read before stands,
	// and NoticeReadTo says how far it reaches.
	NoticeReadFailed = "read_failed"
	// This exchange's history is not read by this terminal.
	NoticeUnsupported = "unsupported"
	// Ordinary orders cancelled or expired without a fill are complete only
	// from AtMS; the exchange deletes them after three days.
	NoticeUnfilledFrom = "unfilled_from"
)

// HistoryPage is one page of a tab and what it can vouch for.
type HistoryPage[T any] struct {
	Rows []T `json:"rows"`
	// Next continues the list, empty at the end.
	Next string `json:"next,omitempty"`
	// Covered is the part of the range the rows are complete for. Absent when
	// nothing is.
	Covered *store.Interval `json:"covered,omitempty"`
	Notices []Notice        `json:"notices"`
	// Pending says a newer read from the exchange is under way, and the tab
	// should ask again when it has had a moment to land.
	Pending bool `json:"pending,omitempty"`
	// Symbols is every market the account has history on, for the filter.
	Symbols []domain.Symbol `json:"symbols"`
}

// TradesPage is one page of executions with a time in [from, to], on one
// market or, with sym empty, on all of them.
func (a *Account) TradesPage(ctx context.Context, from, to int64, sym domain.Symbol, cursor string) (HistoryPage[domain.TradeRecord], error) {
	page := HistoryPage[domain.TradeRecord]{Rows: []domain.TradeRecord{}, Notices: []Notice{}}
	span, notices, known, ok, err := a.historySpan(ctx, store.CoverTrades, from, to, sym)
	if err != nil {
		return page, err
	}
	page.Notices, page.Symbols = notices, known
	if !ok {
		return page, nil
	}
	page.Covered = &span
	after, err := parseCursor(cursor)
	if err != nil {
		return page, err
	}
	rows, err := a.archive.HistoryTrades(ctx, a.key.UserID, a.key.Venue, sym, span.From, span.To, after, HistoryPageSize+1)
	if err != nil {
		return page, err
	}
	if len(rows) > HistoryPageSize {
		rows = rows[:HistoryPageSize]
		last := rows[len(rows)-1]
		page.Next = formatCursor(store.HistoryCursor{AtMS: last.AtMS, Symbol: last.Symbol, ID: last.ID})
	}
	page.Rows = rows
	return page, nil
}

// OrdersPage is one page of finished orders created in [from, to], on one
// market or, with sym empty, on all of them.
func (a *Account) OrdersPage(ctx context.Context, from, to int64, sym domain.Symbol, cursor string) (HistoryPage[domain.OrderRecord], error) {
	page := HistoryPage[domain.OrderRecord]{Rows: []domain.OrderRecord{}, Notices: []Notice{}}
	span, notices, known, ok, err := a.historySpan(ctx, store.CoverOrders, from, to, sym)
	if err != nil {
		return page, err
	}
	page.Notices, page.Symbols = notices, known
	if !ok {
		return page, nil
	}
	page.Covered = &span

	cov, err := a.archive.HistoryCoverage(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return page, err
	}
	syms, err := a.archive.HistorySymbols(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return page, err
	}
	syms = a.readable(syms)
	if n, show := unfilledNotice(cov, syms, span); show {
		page.Notices = append(page.Notices, n)
	}

	after, err := parseCursor(cursor)
	if err != nil {
		return page, err
	}
	rows, err := a.archive.HistoryOrders(ctx, a.key.UserID, a.key.Venue, sym, span.From, span.To, after, HistoryPageSize+1)
	if err != nil {
		return page, err
	}
	if len(rows) > HistoryPageSize {
		rows = rows[:HistoryPageSize]
		last := rows[len(rows)-1]
		page.Next = formatCursor(store.HistoryCursor{AtMS: last.CreatedMS, Symbol: last.Symbol, ID: last.ID})
	}
	page.Rows = rows
	return page, nil
}

// historySpan is the part of [from, to] that can be shown for one kind, what
// the tab has to say about the rest, and every market on file for the filter.
//
// With a market named, completeness is judged on that market alone, which is
// both right and kinder: a slow read on one coin no longer holds back the
// history of another. A market the account never touched has nothing on file,
// and is complete wherever the income history was read, since that is how a
// market would have been found.
func (a *Account) historySpan(ctx context.Context, kind string, from, to int64, sym domain.Symbol) (store.Interval, []Notice, []domain.Symbol, bool, error) {
	cov, err := a.archive.HistoryCoverage(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return store.Interval{}, nil, nil, false, err
	}
	all, err := a.archive.HistorySymbols(ctx, a.key.UserID, a.key.Venue)
	if err != nil {
		return store.Interval{}, nil, nil, false, err
	}
	syms := a.readable(all)
	if sym != "" {
		syms = nil
		for _, s := range all {
			if s == sym {
				syms = []domain.Symbol{sym}
			}
		}
	}
	span, notices, ok := showable(cov, kind, syms, from, to)
	if all == nil {
		all = []domain.Symbol{}
	}
	return span, notices, all, ok, nil
}

// stalestFirst orders markets by how far behind their oldest record is, the
// one never read first. A pass that is cut short then leaves the freshest
// markets behind, rather than the same ones every time.
func stalestFirst(cov store.Coverage, syms []domain.Symbol) {
	behind := func(s domain.Symbol) int64 {
		t, tok := cov.Get(store.CoverTrades, s)
		o, ook := cov.Get(store.CoverOrders, s)
		if !tok || !ook {
			return -1
		}
		return min(t.To, o.To)
	}
	sort.SliceStable(syms, func(i, j int) bool { return behind(syms[i]) < behind(syms[j]) })
}

// readToSlack is how far behind a request the archive may end before the tab
// is told it is behind.
const readToSlack = time.Minute

// showable intersects a requested range with what was read in full.
func showable(cov store.Coverage, kind string, syms []domain.Symbol, from, to int64) (store.Interval, []Notice, bool) {
	whole, ok := accountSpan(cov, kind, syms)
	if !ok {
		return store.Interval{}, []Notice{{Code: NoticeReading}}, false
	}
	notices := []Notice{}
	span := store.Interval{From: from, To: to}
	if whole.From > span.From {
		span.From = whole.From
		notices = append(notices, Notice{Code: NoticeShownFrom, AtMS: whole.From})
	}
	if whole.To < span.To {
		// A read always ends a moment before the request that asked for it.
		// That moment is the tab's "as of", shown beside the rows, and is not
		// news; a read that is falling behind is.
		if span.To-whole.To > readToSlack.Milliseconds() {
			notices = append(notices, Notice{Code: NoticeReadTo, AtMS: whole.To})
		}
		span.To = whole.To
	}
	if span.To < span.From {
		return store.Interval{}, notices, false
	}
	return span, notices, true
}

// unfilledNotice says from when cancelled orders without a fill are complete,
// if that is later than the start of what is shown.
func unfilledNotice(cov store.Coverage, syms []domain.Symbol, shown store.Interval) (Notice, bool) {
	from := shown.From
	for _, s := range syms {
		iv, ok := cov.Get(store.CoverOrdersUnfilled, s)
		if !ok {
			// Read for orders but not for these: nothing older than the read
			// can be vouched for, and the read is shown.To at the latest.
			return Notice{Code: NoticeUnfilledFrom, AtMS: shown.To}, true
		}
		if iv.From > from {
			from = iv.From
		}
	}
	if from > shown.From {
		return Notice{Code: NoticeUnfilledFrom, AtMS: from}, true
	}
	return Notice{}, false
}

// A cursor is the last row's time, market and id, which is its place in the
// newest-first order.
func formatCursor(c store.HistoryCursor) string {
	return strconv.FormatInt(c.AtMS, 10) + ":" + string(c.Symbol) + ":" + c.ID
}

func parseCursor(s string) (store.HistoryCursor, error) {
	if s == "" {
		return store.HistoryCursor{}, nil
	}
	parts := strings.SplitN(s, ":", 3)
	if len(parts) != 3 {
		return store.HistoryCursor{}, fmt.Errorf("a page cursor %q that this did not write", s)
	}
	at, err := strconv.ParseInt(parts[0], 10, 64)
	if err != nil || at <= 0 {
		return store.HistoryCursor{}, fmt.Errorf("a page cursor %q that this did not write", s)
	}
	return store.HistoryCursor{AtMS: at, Symbol: domain.Symbol(parts[1]), ID: parts[2]}, nil
}
