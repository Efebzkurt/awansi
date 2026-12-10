package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A whole-position stop reaches the browser saying so. The adapter read the
// flag and the wire dropped it, so Open Orders went on printing 0.0000: every
// field an order carries has to be carried here too, or it stops at the server.
func TestWireOrderCarriesClosePosition(t *testing.T) {
	stop := domain.Order{
		VenueOrderID: "1000002561634482", Venue: domain.Hyperliquid, Symbol: "DOGEUSDT",
		Purpose: domain.PurposeSL, Side: domain.Sell, Type: domain.Market,
		TriggerPrice: 0.07844, ReduceOnly: true, ClosePosition: true,
		Status: domain.StatusOpen,
	}
	raw, err := json.Marshal(toWireOrder(stop))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"close_position":true`) {
		t.Errorf("wire order = %s, want close_position", raw)
	}

	stop.ClosePosition = false
	raw, _ = json.Marshal(toWireOrder(stop))
	if strings.Contains(string(raw), "close_position") {
		t.Errorf("a sized stop was sent as closing the position: %s", raw)
	}
}
