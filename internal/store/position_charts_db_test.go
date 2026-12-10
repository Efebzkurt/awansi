package store

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A kept chart comes back as it went in, and a second save of the same
// position leaves the first one standing.
func TestAPositionChartIsKeptOnce(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	if _, ok, err := s.PositionChart(ctx, uid, domain.Hyperliquid, "77"); err != nil || ok {
		t.Fatalf("before any save: %v %v", ok, err)
	}
	first := []byte(`{"symbol":"BTCUSDC","bars":[{"t":1,"o":100.5}]}`)
	if err := s.SavePositionChart(ctx, uid, domain.Hyperliquid, "BTCUSDC", "77", first, 1000); err != nil {
		t.Fatal(err)
	}
	if err := s.SavePositionChart(ctx, uid, domain.Hyperliquid, "BTCUSDC", "77", []byte(`{"symbol":"other"}`), 2000); err != nil {
		t.Fatal(err)
	}
	got, ok, err := s.PositionChart(ctx, uid, domain.Hyperliquid, "77")
	if err != nil || !ok {
		t.Fatalf("%v %v", ok, err)
	}
	var a, b any
	_ = json.Unmarshal(first, &a)
	_ = json.Unmarshal(got, &b)
	if ja, _ := json.Marshal(a); string(ja) != func() string { jb, _ := json.Marshal(b); return string(jb) }() {
		t.Fatalf("got %s, want %s", got, first)
	}
}
