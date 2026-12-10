// Sending an order, with no HTTP in it.
//
// This was the middle two hundred lines of handlePlaceOrder, which read a
// request, decided a dozen things and shaped an answer in one function. The
// three do not interleave in time, parse and guard, then decide and act, then
// say what happened, so the middle one lifts out whole.
//
// What it buys is not length. It is that every refusal below returns rather
// than writes, so the sequence can be read end to end as the thing it is: the
// order in which a ticket becomes an order at an exchange, and the eleven
// places that order can stop.

package trading

import (
	"context"
	"errors"
	"math"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trade"
	"github.com/google/uuid"
)

// PlaceTicket is a request that has been read and parsed, and nothing more.
//
// Venue, symbol and side are the fields the caller had to parse to know the
// request was well formed at all, and parsing them twice would be two places
// for a string to become a venue. The rest is what the ticket sent, as it
// sent it: every number is re-derived below before anything is traded.
type PlaceTicket struct {
	UserID uuid.UUID
	Venue  domain.Venue
	Symbol domain.Symbol
	Side   domain.Side

	Type          string
	Price         float64
	TriggerPrice  float64
	Qty           float64
	Notional      float64
	RiskPct       float64
	Leverage      int
	TakeProfit    float64
	StopLoss      float64
	ReduceOnly    bool
	ClientOrderID string
}

// Placed is what reached the exchange, and what this side recorded about it.
type Placed struct {
	// Row is our own record of the entry. Its id is the only handle the browser
	// has for amending or protecting the order afterwards.
	Row store.OrderRow

	// Entry is the venue's answer, and Legs the protective orders it opened
	// alongside where it needs them as separate orders.
	Entry domain.Order
	Legs  []domain.Order

	// TakeProfit and StopLoss are the levels recorded on the entry itself,
	// which is where they live when no legs came back. Zero when the legs are
	// the record instead.
	TakeProfit, StopLoss float64

	// Duplicate says the client order id had been claimed already, so nothing
	// was sent and Row is what happened the first time.
	Duplicate bool
}

// Place turns a parsed ticket into an order at an exchange.
func (s *Service) Place(ctx context.Context, t PlaceTicket) (Placed, error) {
	acct, release, err := s.Open(t.UserID, t.Venue)
	if err != nil {
		return Placed{}, err
	}
	defer release()

	inst, err := s.instrumentFor(ctx, acct, t.Venue, t.Symbol)
	if err != nil {
		return Placed{}, err
	}

	// The leverage ceiling, whenever the market list did not come with one.
	//
	// Not a venue's problem, a shape of problem: a market list can come
	// without a ceiling for some markets, and whenever it is missing, clampLeverage falls
	// back to 25x and refuses an order the venue would have taken at 100.
	//
	// The browser does not have this problem, which is what made it a bad one:
	// the slider reads the signed ladder from /api/leverage and offers what the
	// exchange actually allows, so the dialog let somebody choose 40x and this
	// line told them the most this market allows is 25. Same ladder here, so the
	// two agree, and on every exchange rather than the one that prompted it.
	//
	// Asked only when the request wants more than the fallback would give it.
	// The ladder is cached on the account for six hours and the browser has
	// usually warmed it already, but a miss is a signed round trip to the venue,
	// and an order at 5x should not wait on a question whose answer cannot
	// change the outcome.
	if inst.MaxLeverage <= 0 && t.Leverage > trade.MaxLeverageFallback {
		if limits := acct.LeverageLimits(ctx); limits != nil {
			if lev := limits[t.Symbol]; lev > 0 {
				inst.MaxLeverage = lev
			}
		}
	}

	mark, err := s.markFor(t.Venue, t.Symbol)
	if err != nil {
		return Placed{}, err
	}

	// The balance and positions this order is sized and checked against. While
	// a tab keeps the account current that is the stream's snapshot; otherwise
	// they are read now (see account.Fresh). An account that cannot be read is
	// one whose balance and positions would be a guess, and sizing against a
	// guess, a percentage of equity especially, is refused.
	snap, err := acct.Fresh(ctx, 2*time.Second)
	if err != nil {
		return Placed{}, refuse(refusal.Conflict,
			"the connection to "+string(t.Venue)+" is interrupted, so your "+
				"balance and positions are not current; wait for it to come back")
	}
	// The venue's ladder for this market, and how much position this order adds
	// to. The ceiling at a multiplier is on the whole position, so an order
	// that fits on its own can still carry the position past it. Same side only:
	// in one-way mode an order against the position closes it first. Cached on the
	// account for six hours and warmed by the browser's /api/leverage, so this is
	// not a round trip in front of the order.
	ladder := acct.LeverageTiers(ctx)[t.Symbol]
	held := 0.0
	if !t.ReduceOnly {
		for _, p := range snap.Positions {
			if p.Symbol != t.Symbol || p.Side != t.Side || p.Qty == 0 {
				continue
			}
			px := p.Mark
			if px <= 0 {
				px = mark
			}
			held += math.Abs(p.Qty) * px
		}
	}

	order, err := trade.Validate(trade.Request{
		Venue: t.Venue, Symbol: t.Symbol, Side: t.Side,
		Type:  domain.OrderType(strings.ToLower(t.Type)),
		Price: t.Price, TriggerPrice: t.TriggerPrice,
		Qty: t.Qty, Notional: t.Notional, RiskPct: t.RiskPct,
		Leverage: t.Leverage, TakeProfit: t.TakeProfit, StopLoss: t.StopLoss,
		ReduceOnly: t.ReduceOnly, ClientOrderID: t.ClientOrderID,
	}, inst, mark,
		// The line of the balance this market actually margins in: the
		// symbol's quote asset, in the purse of the sub-exchange it lists on.
		trade.Account{
			Asset:  inst.Quote,
			Equity: snap.Balance.EquityOn(inst.Quote, inst.Dex),
			Free:   snap.Balance.FreeOn(inst.Quote, inst.Dex),
			Read:   snap.Balance.Assets != nil,
		},
		trade.Limits{
			MaxNotional: trade.MaxNotionalDefault, MaxLeverage: inst.MaxLeverage,
			Ladder: ladder, Held: held,
		})
	if err != nil {
		return Placed{}, refuse(refusal.Invalid, err.Error())
	}

	// Whether this entry opens a position or merges into one.
	//
	// Read from the snapshot already taken above, one this handler has refused to proceed without if it is
	// stale. The trader needs it to know whether protection placed after the
	// entry is replacing something or is the first of its kind, and asking the
	// venue again would spend a request during the window where the position
	// has no stop.
	for _, p := range snap.Positions {
		if p.Symbol == t.Symbol && p.Qty != 0 {
			order.AddsToPosition = true
			break
		}
	}

	// The row exists before the venue is called. A retry, a double click, a
	// dropped response, a browser resending on reconnect, then collides with
	// the unique constraint instead of opening a second position.
	row, created, err := s.Ledger.ClaimOrder(ctx, store.OrderRow{
		UserID: t.UserID, Venue: t.Venue, Symbol: t.Symbol,
		ClientOrderID: order.ClientOrderID, Purpose: domain.PurposeEntry,
		Side: order.Side, Type: order.Type, Price: order.Price,
		// The trigger, without which a stop entry is a row that names no price
		// at all: the chart draws a resting order at its price or its trigger,
		// and a row with neither is one it cannot place on the axis.
		TriggerPrice: order.TriggerPrice,
		Qty:          order.Qty, ReduceOnly: order.ReduceOnly, Leverage: order.Leverage,
		Status: domain.StatusSubmitting,
	})
	if err != nil {
		s.Log.Error("claiming an order", "err", err)
		return Placed{}, refuse(refusal.Failed, "That order could not be saved. Please try again.")
	}
	if !created {
		// Already sent once. Answer with what happened the first time rather
		// than sending it again.
		return Placed{Row: row, Duplicate: true}, nil
	}

	// The account is about to change and the user is watching for it.
	acct.Touch()

	entry, follow, err := acct.Trader().Place(ctx, order)
	if err != nil {
		status := domain.StatusRejected
		// A timeout is not a rejection. The order may well be resting on the
		// book, so it is recorded as unknown and left for the reconciler,
		// retrying it is how one intended position becomes two.
		if errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "did not answer") {
			status = domain.StatusUnknown
		}
		if uerr := s.Ledger.MarkOrderFailed(ctx, row.ID, status, err.Error()); uerr != nil {
			s.Log.Error("recording a failed order", "err", uerr)
		}
		// Turned down by the trader before anything was sent: the request was
		// the problem, not the venue. See exchange.Declined.
		kind := refusal.Upstream
		if declined := (exchange.Declined{}); errors.As(err, &declined) {
			kind = refusal.Invalid
		}
		return Placed{}, refusal.Error{
			Kind: kind, Msg: err.Error(),
			Extra: map[string]any{"status": status, "coid": order.ClientOrderID},
		}
	}

	if err := s.Ledger.MarkOrderSent(ctx, row.ID, entry.VenueOrderID, entry.Status, nil); err != nil {
		s.Log.Error("recording a sent order", "err", err)
	}

	// What filled on arrival is written down now, how much and at what price.
	// The daemon's account socket used to write it a moment later; there is no
	// socket now, and an entry recorded as filled with nothing filled is one the
	// net under every bracket, which looks for a fill, never looks at again.
	if entry.Status == domain.StatusFilled || entry.FilledQty > 0 {
		filled := entry
		if filled.ClientOrderID == "" {
			filled.ClientOrderID = order.ClientOrderID
		}
		if filled.Status == domain.StatusFilled && filled.FilledQty <= 0 {
			filled.FilledQty = order.Qty
		}
		entry.FilledQty = filled.FilledQty
		if err := s.Ledger.ApplyOrderUpdate(ctx, t.UserID, filled, nil); err != nil {
			s.Log.Error("recording what an order filled on arrival", "err", err)
		}
	}

	// The protective legs, where the venue needed them as separate orders.
	// Their ids derive from the entry's, so a resent ticket collides with them
	// the way it collides with the entry.
	parent := row.ID
	s.recordLegs(ctx, acct, t.UserID, t.Venue, t.Symbol, &parent, order.Qty, follow,
		func(leg domain.Order) string { return legID(order.ClientOrderID, leg) })

	// The levels, on the entry row, whenever no legs came back for them.
	//
	// An entry that has not filled cannot have legs at all, they close a
	// position and there is none yet, so what is written here is a plan, and
	// the account places it the moment the entry fills. The levels belong to
	// the entry and the browser draws them from it.
	entryTP, entrySL := order.TakeProfit, order.StopLoss
	if len(follow) == 0 && (entryTP > 0 || entrySL > 0) {
		if err := s.Ledger.SetOrderLevels(ctx, row.ID, entryTP, entrySL); err != nil {
			s.Log.Error("recording the levels on an order", "err", err)
		}
	} else {
		entryTP, entrySL = 0, 0
	}

	// A limit that crossed the book filled the moment it arrived, so its plan
	// is due now. Placed here rather than left for the stream or the
	// reconciler, which may be a pass away, or nowhere, on an account no tab
	// is watching. The account's claim keeps any of those from placing it twice.
	if (entryTP > 0 || entrySL > 0) && (entry.Status == domain.StatusFilled || entry.FilledQty > 0) {
		filled := row
		filled.VenueOrderID = entry.VenueOrderID
		filled.TakeProfit, filled.StopLoss = entryTP, entrySL
		filled.FilledQty = entry.FilledQty
		filled.UpdatedAt = time.Now()
		acct.ProtectEntry(ctx, filled)
	}

	s.Log.Info("order sent", "user", t.UserID, "venue", t.Venue, "symbol", t.Symbol,
		"side", order.Side, "qty", order.Qty, "coid", order.ClientOrderID)

	return Placed{
		Row: row, Entry: entry, Legs: follow,
		TakeProfit: entryTP, StopLoss: entrySL,
	}, nil
}
