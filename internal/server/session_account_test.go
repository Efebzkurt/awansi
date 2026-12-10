package server

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The tab reads the account from the venue itself. What the daemon says about
// an account on the socket is its own news alone: a second copy of the balance
// or a position from a pass a minute old would draw over what the venue said a
// second ago.
func TestOnlyTheDaemonsOwnNoticesReachTheTab(t *testing.T) {
	s := &session{}
	bal := domain.VenueBalance{Venue: domain.Hyperliquid, Equity: 5}
	pos := domain.Position{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Qty: 0.17}
	ord := domain.Order{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC", Status: domain.StatusOpen}
	fill := domain.Fill{Venue: domain.Hyperliquid, Symbol: "HYPEUSDC"}
	st := domain.StreamState{Venue: domain.Hyperliquid, Stale: true}
	note := domain.Notice{Level: "error", Title: "Target and stop not placed", Symbol: "HYPEUSDC"}
	for _, e := range []domain.AccountEvent{
		{Kind: domain.AccountBalance, Venue: domain.Hyperliquid, Balance: &bal},
		{Kind: domain.AccountPosition, Venue: domain.Hyperliquid, Position: &pos},
		{Kind: domain.AccountOrder, Venue: domain.Hyperliquid, Order: &ord},
		{Kind: domain.AccountFill, Venue: domain.Hyperliquid, Fill: &fill},
		{Kind: domain.AccountState, Venue: domain.Hyperliquid, State: &st},
		{Kind: domain.AccountNotice, Venue: domain.Hyperliquid, Notice: &note},
	} {
		s.stageAccount(e)
	}
	if len(s.acctOut) != 1 || s.acctOut[0].T != "notice" || s.acctOut[0].Notice.Title != note.Title {
		t.Errorf("staged %+v, want the notice alone", s.acctOut)
	}
}
