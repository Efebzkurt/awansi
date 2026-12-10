package propr

import (
	"context"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Two trades and a stop as Propr listed them on 2026-12-02, newest first: a
// long of 0.00101 BTC opened at 59287 and closed at 59233.
func historyFake(t *testing.T) *Trader {
	f := newFake(t)
	f.trades = []wireTrade{
		{TradeID: "urn:prp-trade:close", OrderID: "urn:prp-order:close", PositionID: "urn:prp-position:P",
			Type: "close", LiquidityType: "taker", Asset: "BTC", Side: "sell", PositionSide: "long",
			Quantity: "0.00101", Price: "59233", QuoteQuantity: "59.82533", Fee: "0.026921", FeeAsset: "USDC",
			RealizedPnl: "-0.05454", PositionSizeBefore: "0.00101", ExecutedAt: "2026-11-30T22:53:47.360Z"},
		{TradeID: "urn:prp-trade:open", OrderID: "urn:prp-order:open", PositionID: "urn:prp-position:P",
			Type: "open", LiquidityType: "taker", Asset: "BTC", Side: "buy", PositionSide: "long",
			Quantity: "0.00101", Price: "59287", QuoteQuantity: "59.87987", Fee: "0.026946", FeeAsset: "USDC",
			RealizedPnl: "0", PositionSizeBefore: "0", ExecutedAt: "2026-11-30T22:53:04.003Z"},
	}
	trig := "59218"
	reason := "position_closed"
	f.orders = []wireOrder{
		{OrderID: "urn:prp-order:stop", IntentID: "254QCX5QFXG35Q5E8PH54E4S7M", Asset: "BTC", Type: "stop_market",
			Side: "sell", PositionSide: "short", Status: "cancelled", Quantity: "0.00101", TriggerPrice: &trig,
			ReduceOnly: true, ClosePosition: true, CumulativeQuantity: "0", CumulativeQuote: "0",
			TimeInForce: "GTC", CancellationReason: &reason,
			CreatedAt: "2026-11-30T22:53:04.560Z", UpdatedAt: "2026-11-30T22:53:47.322Z"},
	}
	return testTrader(t, f)
}

const (
	nov30 = int64(1795996800000) // 2026-11-30T00:00:00Z
	dec01 = nov30 + 86_400_000
)

// Each trade carries the position before it, signed, so the archive can place
// it in a position the way it does Hyperliquid's.
func TestTradeHistoryCarriesProprsOwnFigures(t *testing.T) {
	tr := historyFake(t)
	got, err := tr.TradeHistory(context.Background(), "BTCUSDC", nov30, dec01)
	if err != nil {
		t.Fatal(err)
	}
	if len(got) != 2 {
		t.Fatalf("got %d trades, want 2", len(got))
	}
	cl, op := got[0], got[1]
	if cl.StartPosition != "0.00101" || op.StartPosition != "0" {
		t.Fatalf("start positions %q %q", cl.StartPosition, op.StartPosition)
	}
	if cl.Dir != domain.DirCloseLong || op.Dir != domain.DirOpenLong {
		t.Fatalf("directions %q %q", cl.Dir, op.Dir)
	}
	if cl.Commission != "0.026921" || cl.RealizedPnL != "-0.05454" || cl.Price != "59233" || cl.CommissionAsset != "USDC" {
		t.Fatalf("close trade %+v", cl)
	}
}

func TestTradeHistoryKeepsToItsRangeAndMarket(t *testing.T) {
	tr := historyFake(t)
	got, err := tr.TradeHistory(context.Background(), "BTCUSDC", dec01, dec01+86_400_000)
	if err != nil || len(got) != 0 {
		t.Fatalf("a later range got %d trades, err %v", len(got), err)
	}
	got, err = tr.TradeHistory(context.Background(), "ETHUSDC", nov30, dec01)
	if err != nil || len(got) != 0 {
		t.Fatalf("another market got %d trades, err %v", len(got), err)
	}
	syms, err := tr.IncomeSymbols(context.Background(), nov30, dec01)
	if err != nil || len(syms) != 1 || syms[0] != "BTCUSDC" {
		t.Fatalf("income symbols %v, err %v", syms, err)
	}
}

// A short's size before is written below zero, the archive's sign for short.
func TestSignedBefore(t *testing.T) {
	for _, c := range []struct{ side, size, want string }{
		{"long", "0.5", "0.5"}, {"short", "0.5", "-0.5"}, {"short", "0", "0"}, {"long", "", ""}, {"short", "x", ""},
	} {
		if got := signedBefore(c.side, c.size); got != c.want {
			t.Errorf("signedBefore(%q, %q) = %q, want %q", c.side, c.size, got, c.want)
		}
	}
}

// A cancelled order is final in the archive's words, so it is never asked
// about again, and its type reads as the history tab reads Hyperliquid's.
func TestOrderHistoryInTheArchivesWords(t *testing.T) {
	tr := historyFake(t)
	got, err := tr.OrderHistory(context.Background(), "BTCUSDC", nov30, dec01)
	if err != nil || len(got) != 1 {
		t.Fatalf("got %d orders, err %v", len(got), err)
	}
	o := got[0]
	if o.Status != "CANCELED" || !o.Final() || o.Type != "Stop Market" || o.TriggerPrice != "59218" || !o.ClosePosition {
		t.Fatalf("order %+v", o)
	}
	again, found, err := tr.OrderRecordByID(context.Background(), domain.OrderKindPlain, "BTCUSDC", "urn:prp-order:stop")
	if err != nil || !found || again.ID != o.ID {
		t.Fatalf("by id: %+v %v %v", again, found, err)
	}
	_, found, err = tr.OrderRecordByID(context.Background(), domain.OrderKindPlain, "BTCUSDC", "urn:prp-order:none")
	if err != nil || found {
		t.Fatalf("a missing order: found %v err %v", found, err)
	}
}
