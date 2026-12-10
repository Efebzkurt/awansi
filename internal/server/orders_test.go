package server

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
)

// Boards are per venue, and asking for one this daemon does not carry must not
// quietly fall back to another exchange's tape.
func TestMarkPriceRefusesAnUncarriedVenue(t *testing.T) {
	s := quietServer(t, true)
	if _, err := s.markPrice(domain.Hyperliquid, "BTCUSDT"); err == nil {
		t.Fatal("markPrice answered for a venue with no board")
	}
}

// The venue an order is priced against is the venue it will be sent to, and an
// unnamed one is the default, which is what an unauthenticated visitor sees.
func TestBoardIsPerVenue(t *testing.T) {
	// A bare value rather than NewBoard: what is under test is which board a
	// venue is served, and a real one would dial an exchange to answer that.
	hl := new(feed.Board)
	s := New(nil, map[domain.Venue]*feed.Board{domain.Hyperliquid: hl}, nil)

	if s.board(domain.Hyperliquid) != hl {
		t.Error("the hyperliquid board is not the one served for hyperliquid")
	}
	if s.board("") != hl {
		t.Error("an unnamed venue did not fall back to the default board")
	}
	if s.board("nowhere") != nil {
		t.Error("a venue with no board answered with one")
	}
}
