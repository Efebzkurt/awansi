package trading

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// legClientID derives a protective order's id from its entry's.
//
// Deterministic and inside the alphabet every venue accepts, so the bracket
// legs are as idempotent as the entry they belong to.
func legClientID(entry string, p domain.OrderPurpose) string {
	suffix := "T"
	if p == domain.PurposeSL {
		suffix = "S"
	}
	if len(entry) > 30 {
		entry = entry[:30]
	}
	return entry + suffix
}

// legID is the client id a leg is recorded under: the one it went out with,
// where the venue answer carries one, and otherwise the one derived from its
// entry. Hyperliquid takes only hex ids, so its legs go out with ids of their
// own, and a row under the derived one could never be matched to the venue's.
func legID(entry string, leg domain.Order) string {
	if leg.ClientOrderID != "" {
		return leg.ClientOrderID
	}
	return legClientID(entry, leg.Purpose)
}

// fillMinNotional supplies the smallest order value a venue will accept, where
// its market list does not say.
//
// A zero there does not mean "no minimum", it means the check that would have
// caught
// a five-dollar order is skipped and the venue rejects it instead. The rejection
// is safe but unreadable: an error code where there could have been a sentence
// naming the number to beat.
//
// The public listing has the answer where the venue publishes one. Nothing is invented here: a venue that
// publishes no minimum anywhere still gets none, and the order goes as before.
func (s *Service) fillMinNotional(ctx context.Context, v domain.Venue, inst *domain.Instrument) {
	if inst.MinNotional > 0 || s.Instruments == nil {
		return
	}
	list, err := s.Instruments(ctx, v)
	if err != nil {
		return
	}
	for _, in := range list {
		if in.Symbol == inst.Symbol {
			inst.MinNotional = in.MinNotional
			return
		}
	}
}

// instrumentFor is the venue's own terms for one market: its tick, its step,
// its minimum notional.
//
// Two use cases wanted the same five lines and the same two refusals, and a
// third wants a tolerant version of it, see Close, which goes
// ahead without the list rather than refuse to close a position because a
// market listing failed.
func (s *Service) instrumentFor(ctx context.Context, acct Account,
	v domain.Venue, sym domain.Symbol) (domain.Instrument, error) {

	markets, err := acct.Trader().Markets(ctx)
	if err != nil {
		return domain.Instrument{}, refuse(refusal.Upstream, err.Error())
	}
	inst, listed := markets[sym]
	if !listed {
		return domain.Instrument{}, refuse(refusal.Invalid,
			string(v)+" does not list "+string(sym))
	}
	s.fillMinNotional(ctx, v, &inst)
	return inst, nil
}

// markFor is Mark with the reason its failure has always carried.
//
// Conflict rather than Invalid or Upstream, and the reason is worth keeping:
// nothing is wrong with the request and the venue has not refused anything.
// This daemon is simply not in a position to price the market, so the answer is
// a conflict with the state of the world rather than a fault of either side.
func (s *Service) markFor(v domain.Venue, sym domain.Symbol) (float64, error) {
	mark, err := s.Mark(v, sym)
	if err != nil {
		return 0, refuse(refusal.Conflict, err.Error())
	}
	return mark, nil
}

// FreshMark is the decision markPrice makes, without the board it reads from.
//
// Separate because this is the rule worth testing exhaustively, a stale price
// accepted here is an order sized against a market that has moved, and a test
// for it should not need a live websocket to a venue.
//
// mark is the market's latest mark, the second witness. A quiet market goes
// longer than MarkMaxAge between trades while its feed is perfectly live:
// Hyperliquid XRP went 13 s without one in a two minute sample, and its mark
// arrived every 1.0 to 1.6 s throughout. The last trade is still the price
// whenever it is current. When it is not, a current mark says the feed is
// alive and is the price instead. Both silent is a feed that has stopped,
// and that is still refused.
func FreshMark(p feed.Print, ok bool, mark domain.Funding, v domain.Venue, sym domain.Symbol, now time.Time) (float64, error) {
	tradeFresh := ok && p.Price > 0 && p.AtMS > 0 && now.Sub(time.UnixMilli(p.AtMS)) <= MarkMaxAge
	if !tradeFresh && mark.Mark > 0 && mark.AtMS > 0 && now.Sub(time.UnixMilli(mark.AtMS)) <= MarkMaxAge {
		return mark.Mark, nil
	}
	if !ok || p.Price <= 0 {
		// Not "open it on a chart": it was usually on one, on a tab whose
		// link to the daemon had gone quiet without saying so, and a reload
		// is what brings the price back.
		return 0, fmt.Errorf("There is no live price for %s right now, so nothing was sent. "+
			"Please reload the page and try again.", sym)
	}
	if p.AtMS <= 0 {
		return 0, fmt.Errorf("The last %s price on %s has no time on it, so it cannot be "+
			"told from an old one. Please try again in a moment.", sym, v)
	}
	if age := now.Sub(time.UnixMilli(p.AtMS)); age > MarkMaxAge {
		return 0, fmt.Errorf("The last %s trade seen on %s was %s ago, so this order "+
			"cannot be sized against a current price. Please try again in a moment.", sym, v, age.Round(time.Second))
	}
	return p.Price, nil
}

// OrderRef is one order named by a request, however the caller happened to
// know it.
//
// Known says whether the ledger has a row for it. False is not an error and not
// rare: an order placed in the exchange's own app reaches this terminal down
// the private stream and was never written here. It is still this person's
// order on this person's key.
type OrderRef struct {
	Row     store.OrderRow
	Known   bool
	Venue   domain.Venue
	VenueID string
	Symbol  domain.Symbol
}

// OrderQuery is what a request may say beside an order id, for the case where
// the id is the venue's rather than ours: which exchange it is on, and which
// market, since every venue call about an order takes one.
type OrderQuery struct {
	Venue  string
	Symbol string
}

// ResolveOrder finds the order a request is about, by our id or the venue's.
//
// A tab holds our row id only for orders it read out of the history panel;
// everything it knows about a live order arrived on the private stream, which
// speaks the venue's ids. Insisting on ours is what made cancelling from the
// chart impossible, so both are accepted here and nothing downstream cares
// which one arrived.
//
// The error is a refusal.Error saying why the order cannot be named; nil means it
// was found.
func (s *Service) ResolveOrder(ctx context.Context, userID uuid.UUID, id string, q OrderQuery) (OrderRef, error) {
	// The id from the path, and the venue and symbol hints from the query,
	// which together are one way of saying which order.
	ref := strings.TrimSpace(id)
	if ref == "" {
		return OrderRef{}, refuse(refusal.Invalid, "That is not a valid order.")
	}
	// Only consulted when the id is not one of ours. Our own row names its
	// venue; the venue's id does not, and two exchanges can hand out the same
	// one.
	hinted, hintErr := domain.ParseVenue(strings.ToLower(q.Venue))
	out := OrderRef{Symbol: domain.Symbol(strings.ToUpper(q.Symbol))}

	if id, err := uuid.Parse(ref); err == nil {
		// Scoped to the user in the query itself, so there is no arrangement of
		// ids that reaches somebody else's order.
		row, err := s.Ledger.Order(ctx, userID, id)
		switch {
		case errors.Is(err, store.ErrNoOrder):
			return OrderRef{}, refuse(refusal.NotFound, "That order could not be found.")
		case err != nil:
			return OrderRef{}, refuse(refusal.Failed, "That order could not be loaded. Please try again.")
		}
		if row.VenueOrderID == "" {
			return OrderRef{}, refuse(refusal.Conflict,
				"that order has no exchange id yet; wait for it to be acknowledged")
		}
		return OrderRef{Row: row, Known: true, Venue: row.Venue,
			VenueID: row.VenueOrderID, Symbol: row.Symbol}, nil
	}

	if hintErr != nil {
		return OrderRef{}, refuse(refusal.Invalid,
			"an exchange order id needs the exchange it is on")
	}
	out.Venue, out.VenueID = hinted, ref
	row, err := s.Ledger.OrderByVenueID(ctx, userID, out.Venue, out.VenueID)
	switch {
	case err == nil:
		out.Row, out.Known, out.Symbol = row, true, row.Symbol
	case errors.Is(err, store.ErrNoOrder):
		// The symbol is the one thing we then have to be told, because every
		// venue call about an order takes one.
		if out.Symbol == "" {
			return OrderRef{}, refuse(refusal.NotFound, "That order could not be found.")
		}
	default:
		return OrderRef{}, refuse(refusal.Failed, "That order could not be loaded. Please try again.")
	}
	return out, nil
}

// pickF is "the new value, or the old one where nothing was asked for". Zero is
// how the browser says "leave this alone", which is safe here because none of
// these three fields is ever legitimately zero on a resting order.
func pickF(next, cur float64) float64 {
	if next > 0 {
		return next
	}
	return cur
}

// MarkMaxAge is how old the last print may be and still size an order.
//
// Every order is sized against the last trade this daemon saw. A price is a
// claim about the market *now*, and a socket that dropped four minutes ago
// leaves a number that still looks like one, so the age is checked rather
// than the presence, and an order sized against a stale market is refused
// instead of sent. Ten seconds is long enough for a thin market between prints
// and short enough that nothing moves far inside it.
const MarkMaxAge = 10 * time.Second
