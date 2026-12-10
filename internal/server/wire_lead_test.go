package server

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/feed"
)

// A field on feed.Update that updateEnvelope does not copy never reaches the
// browser, and nothing fails. The session ahead of a range snapshot's first
// bar is what puts the day's VWAP on a small span.
func TestARangeSnapshotCarriesItsSessionLead(t *testing.T) {
	u := feed.Update{Kind: "snapshot", Lead: &candles.SessionSums{Day: 86_400_000, Turnover: 10, Volume: 2, SumSq: 50, Bars: 3}}
	raw, err := json.Marshal(updateEnvelope(u))
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(raw), `"lead":{"day":86400000,"q":10,"v":2,"sq":50,"n":3}`) {
		t.Errorf("frame %s", raw)
	}
}
