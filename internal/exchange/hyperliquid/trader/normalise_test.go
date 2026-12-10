package trader

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

func TestOrderStatusDone(t *testing.T) {
	for s, want := range map[domain.OrderStatus]bool{
		domain.StatusFilled:     true,
		domain.StatusCanceled:   true,
		domain.StatusRejected:   true,
		domain.StatusExpired:    true,
		domain.StatusOpen:       false,
		domain.StatusPartial:    false,
		domain.StatusSubmitting: false,
		// The important one: unknown is not done. Treating it as settled is how
		// an order that actually filled is forgotten.
		domain.StatusUnknown: false,
	} {
		if got := s.Done(); got != want {
			t.Errorf("%q.Done() = %v, want %v", s, got, want)
		}
	}
}

func TestSideOpposite(t *testing.T) {
	if domain.Buy.Opposite() != domain.Sell || domain.Sell.Opposite() != domain.Buy {
		t.Fatal("Side.Opposite is not an involution")
	}
}

// A stop entry is drawn at its trigger. Its limit price is only the slippage
// cap its market order fires with, and kept as the price, the chart drew the
// entry at the cap.
func TestHyperliquidStopEntryIsDrawnAtItsTrigger(t *testing.T) {
	o := hyperliquid.OrderRecord{Status: "open", Order: hyperliquid.OpenOrder{
		Coin: "XRP", Side: "B", Oid: 562625984293, IsTrigger: true, IsPositionTpsl: false,
		ReduceOnly: false, TriggerPx: "1.6009", LimitPx: "1.6809", OrderType: "Stop Market",
		Sz: "7", OrigSz: "7",
	}}.Domain()
	if o.Type != domain.Stop || o.Purpose != domain.PurposeEntry {
		t.Errorf("type %q purpose %q, want a stop entry", o.Type, o.Purpose)
	}
	if o.TriggerPrice != 1.6009 || o.Price != 0 {
		t.Errorf("trigger %g price %g, want 1.6009 and no price", o.TriggerPrice, o.Price)
	}
}
