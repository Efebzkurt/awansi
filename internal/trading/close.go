// Getting out of a position. Moving an order that has not filled is amend.go.
//
// The other two thirds of the order path. handlePlaceOrder's middle came out
// into place.go for a reason that applies to these unchanged: parse and
// guard, then decide and act, then say what happened, and the three do not
// interleave in time. What is left in the server's handler is HTTP.
//
// Both of these are about something that already exists, a position the venue
// is holding, an order resting on its book, which is why every refusal below
// carries a sentence rather than a code. Somebody is reading it while trying to
// get out of a trade.

package trading

import (
	"context"
	"math"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/google/uuid"
)

// CloseTicket is a close request that has been read, and nothing more.
type CloseTicket struct {
	UserID uuid.UUID
	Venue  domain.Venue
	Symbol domain.Symbol

	// Type is "limit" for a close that rests, anything else for the market
	// close this route has always been. Price is where it rests, and zero means
	// the live price.
	Type  string
	Price float64

	// Fraction is how much of the position to take off, as a share between zero
	// and one. Absent or one is the whole thing, which is what this route has
	// always done.
	//
	// A share, applied to the venue's own size here rather than sent as a
	// quantity from the browser, for the same reason the size was never sent: a
	// tab that has been open for ten minutes does not know what is on, and
	// "close 50%" of a stale number is a remainder nobody is watching.
	Fraction float64
}

// Close takes a position off, whole or in part.
func (s *Service) Close(ctx context.Context, t CloseTicket) (domain.Order, error) {
	acct, release, err := s.Open(t.UserID, t.Venue)
	if err != nil {
		return domain.Order{}, err
	}
	defer release()

	pos, err := s.OpenPosition(ctx, acct, t.Symbol)
	if err != nil {
		return domain.Order{}, err
	}

	if t.Fraction < 0 || t.Fraction > 1 {
		return domain.Order{}, refuse(refusal.Invalid,
			"a share of a position is between 0 and 1")
	}

	// The venue's own instruments, for the step a size must land on and the tick
	// a price must. Read once: a limit close needs both.
	//
	// Not instrumentFor, which refuses when the venue will not answer. A market
	// close of the whole position needs neither number, and refusing it because
	// the market list was slow would be refusing the one request somebody makes
	// when they want out now.
	markets, marketsErr := acct.Trader().Markets(ctx)
	inst, haveInst := domain.Instrument{}, false
	if marketsErr == nil {
		inst, haveInst = markets[t.Symbol]
	}

	qty, err := shareOf(*pos, t.Fraction, inst, haveInst)
	if err != nil {
		return domain.Order{}, err
	}

	out := domain.PlaceOrder{
		Symbol: t.Symbol, Side: pos.Side.Opposite(), Type: domain.Market,
		// The venue's own size, never the browser's: closing "what I think is
		// open" is how a partial close leaves a remainder nobody is watching.
		Qty: qty, ReduceOnly: true,
	}

	if strings.EqualFold(strings.TrimSpace(t.Type), string(domain.Limit)) {
		px, err := s.restingPriceFor(t.Venue, t.Symbol, t.Price, inst, haveInst)
		if err != nil {
			return domain.Order{}, err
		}
		out.Type = domain.Limit
		out.Price = px
	}

	coid, err := newClientOrderID()
	if err != nil {
		return domain.Order{}, refuse(refusal.Failed,
			"could not build an order id")
	}
	out.ClientOrderID = coid

	acct.Touch()
	entry, _, err := acct.Trader().Place(ctx, out)
	if err != nil {
		return domain.Order{}, refusal.Error{
			Kind: refusal.Upstream, Msg: err.Error(),
			// So the press that asked can recognise the venue's own report of
			// the same refusal and not announce it twice.
			Extra: map[string]any{"coid": coid},
		}
	}
	return entry, nil
}

// OpenPosition is what the venue says is open on this market.
//
// The position comes from the venue rather than from anything the browser sent:
// closing "what I think is open" is how a partial close leaves a remainder
// nobody is watching, and adding margin to what a tab believes is isolated is
// the same mistake with the margin mode. The stream's snapshot first, and the
// venue's own listing when the stream has not caught up, a position opened a
// second ago is real whether or not a frame has arrived about it.
func (s *Service) OpenPosition(ctx context.Context, acct Account,
	symbol domain.Symbol) (*domain.Position, error) {

	snap, err := acct.Fresh(ctx, time.Second)
	if err != nil {
		return nil, refuse(refusal.Upstream, err.Error())
	}
	var pos *domain.Position
	for _, p := range snap.Positions {
		if p.Symbol == symbol {
			cp := p
			pos = &cp
			break
		}
	}
	// Only when the snapshot has never heard of the market. A snapshot that
	// names it at zero is an answer, the position was closed and the frame
	// saying so arrived, and asking the venue again would be a signed request
	// to be told the same thing.
	if pos == nil {
		live, err := acct.Trader().Positions(ctx)
		if err != nil {
			return nil, refuse(refusal.Upstream, err.Error())
		}
		for _, p := range live {
			if p.Symbol == symbol {
				cp := p
				pos = &cp
				break
			}
		}
	}
	if pos == nil || pos.Qty == 0 {
		return nil, refuse(refusal.NotFound, "There is no open position in "+string(symbol)+".")
	}
	return pos, nil
}

// shareOf is how much of a position a close takes off.
//
// Whole position by default, and exactly the venue's figure when it is the
// whole position: a full close must leave nothing behind, and a size that has
// been through a rounding step cannot promise that.
func shareOf(pos domain.Position, fraction float64,
	inst domain.Instrument, haveInst bool) (float64, error) {

	if fraction <= 0 || fraction >= 1 {
		return pos.Qty, nil
	}

	qty := pos.Qty * fraction
	// Down to the venue's step, never up: rounding a share upward is how a
	// "close half" becomes an order the exchange refuses for exceeding the
	// position, or a reduce-only that quietly takes more than was asked. The
	// epsilon is for the sizes that are already on the step and land a float's
	// hair below it.
	if haveInst && inst.StepSize > 0 {
		qty = math.Floor(qty/inst.StepSize+1e-9) * inst.StepSize
	}
	min := 0.0
	if haveInst {
		min = inst.MinQty
	}
	if qty <= 0 || (min > 0 && qty < min) {
		return 0, refuse(refusal.Conflict, "That part of the position is smaller than the smallest size "+
			string(pos.Symbol)+" can be traded in.")
	}
	return qty, nil
}

// restingPriceFor is where a limit close sits.
//
// A limit close rests at a price instead of crossing the spread: it pays the
// maker fee rather than the taker one and gets out at a price you named, and in
// exchange it might not get out at all. That is a real trade-off rather than a
// better option, which is why it is a choice at the moment of closing rather
// than a setting somewhere.
//
// Zero means the live price, which is what "close here" means. Read from the
// feed rather than taken from the browser, for the same reason the size is: the
// number that decides where an order rests should not have been sitting in a
// tab for the last ten minutes.
func (s *Service) restingPriceFor(venue domain.Venue, symbol domain.Symbol, want float64,
	inst domain.Instrument, haveInst bool) (float64, error) {

	px := want
	if px <= 0 {
		m, err := s.Mark(venue, symbol)
		if err != nil {
			return 0, refuse(refusal.Conflict, err.Error())
		}
		px = m
	}
	// Rounded to the venue's tick, or it is refused on arrival. The market close
	// never needed this because a market order carries no price.
	if haveInst && inst.TickSize > 0 {
		px = math.Round(px/inst.TickSize) * inst.TickSize
	}
	if px <= 0 {
		return 0, refuse(refusal.Conflict,
			"there is no live price for "+string(symbol)+" to rest a close at")
	}
	return px, nil
}
