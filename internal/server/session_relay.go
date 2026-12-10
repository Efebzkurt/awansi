package server

import (
	"context"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// A relayed venue is one whose account the daemon reads for the browser, see
// exchange.Streamer. Its tab is sent everything the account says, where a
// venue the browser reads itself is sent notices only (stageAccount).

// relays reports whether an account is read by the daemon for the tab.
func relays(acct *account.Account) bool {
	_, ok := acct.Trader().(exchange.Streamer)
	return ok
}

// relayed reports whether this tab holds a relayed account on a venue.
func (s *session) relayed(v domain.Venue) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, h := range s.accounts {
		if h.venue == v {
			return relays(h.acct)
		}
	}
	return false
}

// pushAccountSnapshot sends a relayed account as it stands, for a tab that has
// just attached: what streamed before it arrived is not sent again.
func (s *session) pushAccountSnapshot(ctx context.Context, snap account.Snapshot) {
	if snap.Balance.AtMS > 0 {
		bal := snap.Balance
		s.send(ctx, envelope{T: "balance", Venue: snap.Venue, Balance: &bal})
	}
	for _, p := range snap.Positions {
		pos := p
		s.send(ctx, envelope{T: "position", Venue: snap.Venue, Symbol: pos.Symbol, Position: &pos})
	}
	for _, o := range snap.Orders {
		order := toWireOrder(o)
		s.send(ctx, envelope{T: "order", Venue: snap.Venue, Symbol: o.Symbol, Order: &order})
	}
	state := snap.State
	state.Venue = snap.Venue
	s.send(ctx, envelope{T: "account", Venue: snap.Venue, Account: &state})
}

// stageRelayed turns one event on a relayed account into a frame.
func (s *session) stageRelayed(e domain.AccountEvent) {
	var env envelope
	switch e.Kind {
	case domain.AccountBalance:
		if e.Balance == nil {
			return
		}
		b := *e.Balance
		env = envelope{T: "balance", Venue: e.Venue, Balance: &b}
	case domain.AccountState:
		if e.State == nil {
			return
		}
		st := *e.State
		env = envelope{T: "account", Venue: e.Venue, Account: &st}
	case domain.AccountOrder:
		if e.Order == nil {
			return
		}
		o := toWireOrder(*e.Order)
		env = envelope{T: "order", Venue: e.Venue, Symbol: e.Order.Symbol, Order: &o}
	case domain.AccountFill:
		if e.Fill == nil {
			return
		}
		f := *e.Fill
		env = envelope{T: "fill", Venue: e.Venue, Symbol: f.Symbol, Fill: &f}
	case domain.AccountPosition:
		if e.Position == nil {
			return
		}
		p := *e.Position
		env = envelope{T: "position", Venue: e.Venue, Symbol: p.Symbol, Position: &p}
	default:
		return
	}
	s.mu.Lock()
	s.acctOut = append(s.acctOut, env)
	s.mu.Unlock()
}
