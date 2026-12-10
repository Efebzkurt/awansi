package feed

import (
	"context"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// markedMarket is a scripted market that also serves marks.
type markedMarket struct {
	*scriptedMarket
	asked []string
}

func (m *markedMarket) MarkStreams() (exchange.StreamSpec, error) {
	return exchange.StreamSpec{Name: "test/marks"}, nil
}

func (m *markedMarket) MarkSubscribe(syms []domain.Symbol, on bool, _ int64) ([]byte, error) {
	for _, s := range syms {
		m.asked = append(m.asked, string(s))
	}
	return nil, nil
}

func mark(sym domain.Symbol, px float64, ms int64) domain.Event {
	return funding(domain.Funding{Symbol: sym, Rate: 0.0001, NextMS: 1700000000000, Mark: px, AtMS: ms})
}

// A venue with no mark socket has no mark board, and the positions on it stay
// with the account poll.
func TestMarkBoardIsNilWhereTheVenueServesNoMarks(t *testing.T) {
	if b := NewMarkBoard(events(domain.Hyperliquid, mark("BTCUSDT", 1, 1)), quiet()); b != nil {
		t.Fatal("a market without MarkStreams got a mark board")
	}
}

// The mark board asks for marks, not trades, and keeps the newest mark on each
// market a tab holds.
func TestMarkBoardKeepsTheNewestMarkOnAHeldMarket(t *testing.T) {
	m := &markedMarket{scriptedMarket: events(domain.Hyperliquid,
		mark("DOGEUSDT", 0.0811, 2000),
		mark("DOGEUSDT", 0.0809, 1000), // late on a reconnect
		mark("BTCUSDT", 61000, 2000),   // nobody holds it
	)}
	b := NewMarkBoard(m, quiet())
	if b == nil {
		t.Fatal("no mark board for a market that serves marks")
	}
	if payload, _ := b.control([]domain.Symbol{"DOGEUSDT"}, true, 1); payload != nil || strings.Join(m.asked, ",") != "DOGEUSDT" {
		t.Fatalf("control went to %v, want the market's MarkSubscribe", m.asked)
	}

	release := b.Watch(context.Background(), []domain.Symbol{"DOGEUSDT"})
	for i := 0; i < 3; i++ {
		b.onMessage([]byte("{}"), 5000)
	}

	got := b.Marks([]domain.Symbol{"DOGEUSDT", "BTCUSDT"})
	if len(got) != 1 || got[0].Symbol != "DOGEUSDT" || got[0].Mark != 0.0811 || got[0].AtMS != 2000 {
		t.Fatalf("marks %+v, want only DOGEUSDT at 0.0811 from 2000", got)
	}
	if got[0].NextMS == 0 || got[0].Rate == 0 {
		t.Errorf("mark lost the venue's rate or funding time: %+v", got[0])
	}

	// Let go, and the mark goes with the hold.
	release()
	if got := b.Marks([]domain.Symbol{"DOGEUSDT"}); len(got) != 0 {
		t.Errorf("marks %+v after the last hold was released, want none", got)
	}
}
