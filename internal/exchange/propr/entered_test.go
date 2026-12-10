package propr

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A Propr trade as the API sends it: what the position on its side was
// before it, unsigned.
func enteredTrade(id, side, posSide, qty, before, at string) wireTrade {
	return wireTrade{TradeID: id, OrderID: "O" + id, Asset: "BTC", Side: side, PositionSide: posSide,
		Quantity: qty, Price: "58320", Fee: "0", FeeAsset: "USDC", RealizedPnl: "0",
		PositionSizeBefore: before, ExecutedAt: at}
}

func lastPosition(t *testing.T, got []domain.AccountEvent) domain.Position {
	t.Helper()
	for i := len(got) - 1; i >= 0; i-- {
		if got[i].Kind == domain.AccountPosition {
			return *got[i].Position
		}
	}
	t.Fatal("no position event")
	return domain.Position{}
}

// The chart draws a dotted path from the candle a position was entered in, so
// the stream says when that was: the trade that opened it from flat. The
// position frame comes before the trade that made it, so the stamp is said
// again once the trade lands.
func TestStreamStampsWhenAPositionWasEntered(t *testing.T) {
	var got []domain.AccountEvent
	s := &stream{t: &Trader{}, sink: func(e domain.AccountEvent) { got = append(got, e) },
		held: map[string]wirePosition{}}
	short := longBTC("0.002")
	short.PositionSide = "short"
	frame := func(kind string, v any) {
		s.onMessage([]byte(`{"type":"`+kind+`","data":`+mustJSON(t, v)+`}`), 1)
	}

	frame("position.opened", short)
	if p := lastPosition(t, got); p.EnteredMS != 0 {
		t.Fatalf("stamped before any trade: %d", p.EnteredMS)
	}
	opened := "2026-12-10T21:00:05Z"
	frame("trade.created", enteredTrade("1", "sell", "short", "0.001", "0", opened))
	if p := lastPosition(t, got); p.EnteredMS != ms(opened) || p.Side != domain.Sell {
		t.Fatalf("after the opening trade: %+v", p)
	}

	// Adding to it leaves the time where it was.
	frame("trade.created", enteredTrade("2", "sell", "short", "0.001", "0.001", "2026-12-10T22:00:00Z"))
	frame("position.updated", short)
	if p := lastPosition(t, got); p.EnteredMS != ms(opened) {
		t.Fatalf("an add moved the entry: %d", p.EnteredMS)
	}

	// Closed, and opened again the other way: the new opening is the time.
	frame("trade.created", enteredTrade("3", "buy", "short", "0.002", "0.002", "2026-12-10T23:00:00Z"))
	frame("position.closed", wirePosition{PositionID: short.PositionID, Asset: "BTC", PositionSide: "short", Quantity: "0", Status: "closed"})
	again := "2026-12-10T23:30:00Z"
	frame("trade.created", enteredTrade("4", "buy", "long", "0.001", "0", again))
	frame("position.opened", longBTC("0.001"))
	if p := lastPosition(t, got); p.EnteredMS != ms(again) {
		t.Fatalf("reopened: %d, want %d", p.EnteredMS, ms(again))
	}
}

// A stream that connects with a position already open reads the recent
// trades to find when it was entered, newest first as Propr lists them.
func TestSnapshotStampsAnOpenPositionFromTheRecentTrades(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.002")}
	opened := "2026-12-10T21:00:05Z"
	f.trades = []wireTrade{
		enteredTrade("2", "buy", "long", "0.001", "0.001", "2026-12-10T22:00:00Z"),
		enteredTrade("1", "buy", "long", "0.001", "0", opened),
	}
	var got []domain.AccountEvent
	s := &stream{t: testTrader(t, f), sink: func(e domain.AccountEvent) { got = append(got, e) },
		held: map[string]wirePosition{}}
	s.snapshot(context.Background())
	if p := lastPosition(t, got); p.EnteredMS != ms(opened) {
		t.Fatalf("snapshot position %+v", p)
	}
}

func mustJSON(t *testing.T, v any) string {
	t.Helper()
	b, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	return string(b)
}
