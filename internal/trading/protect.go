package trading

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// checkLevels refuses a target or stop on the wrong side of the price it is
// measured from.
//
// That is the mark on a filled position and the entry on anything else. Before
// a fill the entry is the price the trade will have, and a level on the wrong
// side of it is a loss taken the instant it fills. After a fill the entry is
// history: a long that has run can have its stop above the entry, locking in
// part of the move, and one under water can take profit below it. What such a
// level must not do is sit on the wrong side of the market, where the venue
// would fire it the moment it rested. A resting order is passed here with no
// mark, and is measured from the price it waits at.
func checkLevels(pos domain.Position, tp, sl float64) error {
	if tp <= 0 && sl <= 0 {
		// Both cleared. A position with no protection is a decision the user is
		// allowed to make; it is not an error.
		return nil
	}
	long := pos.Side == domain.Buy
	if pos.Entry <= 0 {
		return errors.New("This position has no entry price yet. Please try again in a moment.")
	}
	ref, from := pos.Entry, "the entry"
	if pos.Mark > 0 {
		ref, from = pos.Mark, "the market price"
	}
	if tp > 0 {
		if long && tp <= ref {
			return errors.New("On a long, the target has to be above " + from + ".")
		}
		if !long && tp >= ref {
			return errors.New("On a short, the target has to be below " + from + ".")
		}
	}
	if sl > 0 {
		if long && sl >= ref {
			return errors.New("On a long, the stop has to be below " + from + ".")
		}
		if !long && sl <= ref {
			return errors.New("On a short, the stop has to be above " + from + ".")
		}
	}
	return nil
}

// openPosition is what the venue says is open on one symbol.
//
// The stream's snapshot first, the venue's own answer second. The snapshot is
// current whenever the private socket is up, and the round trip is what covers
// the case where it is not, which is exactly when a user is most likely to be
// reaching for their stop.
func (s *Service) openPosition(ctx context.Context, acct Account, symbol domain.Symbol) (domain.Position, error) {
	snap, err := acct.Fresh(ctx, 2*time.Second)
	if err != nil {
		return domain.Position{}, fmt.Errorf("could not read your positions: %w", err)
	}
	for _, p := range snap.Positions {
		if p.Symbol == symbol && p.Qty != 0 {
			return p, nil
		}
	}
	live, err := acct.Trader().Positions(ctx)
	if err != nil {
		return domain.Position{}, fmt.Errorf("could not read your positions: %w", err)
	}
	for _, p := range live {
		if p.Symbol == symbol && p.Qty != 0 {
			return p, nil
		}
	}
	return domain.Position{}, fmt.Errorf("There is no open position in %s.", symbol)
}

// positionOn reports whether the venue is holding a position on one market.
//
// The question behind it is narrow: can a reduce-only order be placed here
// right now. So a size of zero is no position, venues report a close as an
// update with no size rather than as a removal, and a row left at zero would
// answer yes to a market that is flat.
func positionOn(snap account.Snapshot, sym domain.Symbol) bool {
	for _, p := range snap.Positions {
		if p.Symbol == sym && p.Qty != 0 {
			return true
		}
	}
	return false
}

// ProtectTicket is where the target and the stop on an open position should
// sit. Zero removes a level: dragging a stop off the chart has to withdraw it
// from the exchange too, or the line disappears from the screen while the
// order stays on the book.
type ProtectTicket struct {
	UserID     uuid.UUID
	Venue      domain.Venue
	Symbol     domain.Symbol
	TakeProfit float64
	StopLoss   float64
}

// ProtectPosition moves the take-profit and stop-loss on an open position.
//
// This is what the chart's draggable levels do now. In the terminal this
// replaces, dragging a level moved a line on a canvas and the exchange never
// heard about it, which is the same class of lie as a simulated fill drawn
// over a live market, and it is gone for the same reason.
//
// The size comes from the venue's own position rather than from the browser, on
// the same principle as closing: protection sized against what the tab believes
// is open leaves a remainder unprotected when the two disagree.
func (s *Service) ProtectPosition(ctx context.Context, t ProtectTicket) ([]domain.Order, domain.Position, error) {
	acct, release, err := s.Open(t.UserID, t.Venue)
	if err != nil {
		return nil, domain.Position{}, err
	}
	defer release()

	pos, err := s.openPosition(ctx, acct, t.Symbol)
	if err != nil {
		return nil, domain.Position{}, refuse(refusal.NotFound, err.Error())
	}

	// The same rule the chart draws by, checked here because this side decides.
	// A stop on the wrong side of the entry is not a stop; it is a loss taken
	// the instant the order rests.
	if err := checkLevels(pos, t.TakeProfit, t.StopLoss); err != nil {
		return nil, domain.Position{}, refuse(refusal.Invalid, err.Error())
	}

	acct.Touch()
	legs, err := acct.Trader().Protect(ctx, domain.Protection{
		Symbol: t.Symbol, Side: pos.Side, Qty: pos.Qty,
		TakeProfit: t.TakeProfit, StopLoss: t.StopLoss,
	})
	if err != nil {
		return nil, domain.Position{}, refuse(refusal.Upstream, err.Error())
	}

	// Recorded before it is answered, so the ledger holds the levels the
	// exchange was asked for even if the tab that asked goes away.
	s.recordLegs(ctx, acct, t.UserID, t.Venue, t.Symbol, nil, pos.Qty, legs, venueOrMintedID)

	s.Log.Info("protection changed", "user", t.UserID, "venue", t.Venue, "symbol", t.Symbol,
		"tp", t.TakeProfit, "sl", t.StopLoss)
	return legs, pos, nil
}

// ProtectResting moves the target and the stop on an entry that has not
// filled yet.
//
// The sibling of ProtectPosition, and separate from it because the thing being
// protected is different in kind. There is no position: there is an intention
// to have one, resting on the book at a price, and the exits belong to that
// order rather than to anything that is on. Which makes this the one protective
// act that is not sized from what the venue says is open, the venue says
// nothing is.
//
// The answer is the entry's row as it now stands, and the legs the venue opened
// for it where it took them as separate orders.
func (s *Service) ProtectResting(ctx context.Context, userID uuid.UUID, ref OrderRef,
	tp, sl float64) (store.OrderRow, []domain.Order, error) {

	// Unlike a cancel, this needs the order's own terms, its side, its size
	// and the price it is resting at, and only the ledger has those. An order
	// this terminal never recorded cannot be amended through it.
	if !ref.Known {
		return store.OrderRow{}, nil, refuse(refusal.NotFound,
			"this terminal has no record of that order, so it cannot change "+
				"its levels; set them where the order was placed")
	}
	row := ref.Row

	switch {
	case row.Purpose != domain.PurposeEntry:
		return store.OrderRow{}, nil, refuse(refusal.Conflict,
			"that order is a TP or SL, not an entry; move it by dragging its own line")
	case row.Status != domain.StatusOpen && row.Status != domain.StatusPartial:
		return store.OrderRow{}, nil, refuse(refusal.Conflict, "This order is no longer open, so it cannot be protected.")
	}

	// Where this order is waiting, which is not always in the same column.
	// A limit rests at its price; a stop entry rests at its trigger and has no
	// price at all. Reading only the first made every level on a stop entry
	// refuse with "this position has no entry price yet", and a stop entry is
	// half of what the ticket offers, since above the market is exactly where
	// one rests.
	restingAt := row.Price
	if restingAt <= 0 {
		restingAt = row.TriggerPrice
	}

	// The same rule the chart draws by, against the price this order is waiting
	// at rather than an entry that has happened. A stop on the wrong side of a
	// resting limit is a loss taken the instant it fills.
	if err := checkLevels(domain.Position{
		Side: row.Side, Entry: restingAt, Symbol: row.Symbol,
	}, tp, sl); err != nil {
		return store.OrderRow{}, nil, refuse(refusal.Invalid, err.Error())
	}

	acct, release, err := s.Open(userID, ref.Venue)
	if err != nil {
		return store.OrderRow{}, nil, err
	}
	defer release()

	acct.Touch()

	// Whether the venue can hold this bracket yet. It is two reduce-only
	// orders, and those need something to reduce: an entry that has not
	// filled cannot carry them, so its levels are written as a plan the
	// account places the moment it fills.
	snap, err := acct.Fresh(ctx, 2*time.Second)
	if err != nil {
		return store.OrderRow{}, nil, refuse(refusal.Upstream, "could not read your positions: "+err.Error())
	}
	canHoldItNow := positionOn(snap, row.Symbol)

	var legs []domain.Order
	if canHoldItNow {
		legs, err = acct.Trader().AmendProtection(ctx, domain.BracketAmend{
			Symbol: row.Symbol, VenueOrderID: ref.VenueID,
			Side: row.Side, Qty: row.Qty,
			TakeProfit: tp, StopLoss: sl,
		})
		if err != nil {
			return store.OrderRow{}, nil, refuse(refusal.Upstream, err.Error())
		}
	}

	// Written after the exchange agreed, or, where it cannot be asked yet,
	// as the plan the account places the moment this entry fills.
	//
	// The same record either way, and the same record placing an order writes:
	// see the levels branch at the end of Place, and protectOnFill in
	// internal/account, which is what reads it back. Where the bracket went as
	// separate orders those orders are the record and the entry keeps none.
	if len(legs) == 0 {
		if err := s.Ledger.SetOrderLevels(ctx, row.ID, tp, sl); err != nil {
			s.Log.Error("recording the levels on an order", "err", err)
			return store.OrderRow{}, nil, refuse(refusal.Failed, "Those levels could not be saved. Please try again.")
		}
		row.TakeProfit, row.StopLoss = tp, sl
	}
	parent := row.ID
	s.recordLegs(ctx, acct, userID, ref.Venue, row.Symbol, &parent, row.Qty, legs, venueOrMintedID)

	s.Log.Info("levels changed on a resting order", "user", userID, "venue", ref.Venue,
		"symbol", row.Symbol, "tp", tp, "sl", sl,
		// false means the venue was never asked, and the account will place
		// these when the entry fills.
		"at_venue", canHoldItNow)
	return row, legs, nil
}

// recordLegs writes the protective orders a venue opened into the ledger.
//
// Three places did this with the same row and a different id: an entry's legs
// take ids derived from the entry's, so a resent ticket collides with them;
// levels moved later take the venue's own id, or a fresh one. The id is the
// only difference, so it is the argument. A leg that will not record is logged
// and not refused: it exists at the exchange whatever the ledger says, and the
// reconciler will find it.
func (s *Service) recordLegs(ctx context.Context, acct Account, userID uuid.UUID, venue domain.Venue,
	symbol domain.Symbol, parent *uuid.UUID, qty float64, legs []domain.Order,
	idFor func(domain.Order) string) {

	for _, l := range legs {
		row, _, err := s.Ledger.ClaimOrder(ctx, store.OrderRow{
			UserID: userID, Venue: venue, Symbol: symbol,
			ClientOrderID: idFor(l), ParentID: parent, Purpose: l.Purpose,
			Side: l.Side, Type: l.Type, TriggerPrice: l.TriggerPrice,
			Qty: qty, ReduceOnly: true, Status: l.Status,
			VenueOrderID: l.VenueOrderID,
		})
		if err != nil {
			s.Log.Error("recording a protective order", "err", err)
			continue
		}
		// Hyperliquid answers a target or a stop with "waiting for trigger"
		// and no id. The daemon's account socket used to fill the id in a
		// moment later; there is none now, and a leg the ledger cannot name
		// at the venue is one that cannot be cancelled by its row. So the
		// venue is asked for it, by the client id it was sent with.
		if row.VenueOrderID == "" && l.Status != domain.StatusRejected {
			if _, err := acct.Observe(ctx, row); err != nil {
				s.Log.Warn("reading back a protective order", "err", err)
			}
		}
	}
}

// venueOrMintedID is a leg's own client id, or a fresh one where the venue
// gave it none.
func venueOrMintedID(l domain.Order) string {
	if l.ClientOrderID != "" {
		return l.ClientOrderID
	}
	id, _ := newClientOrderID()
	return id
}
