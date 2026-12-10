package trading

import (
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
)

// A stop on the wrong side of the entry is not a stop, it is a loss taken the
// instant the order rests. The chart clamps a dragged level to the right side;
// this is the check that holds when the request does not come from the chart.
func TestCheckLevels(t *testing.T) {
	long := domain.Position{Side: domain.Buy, Entry: 100}
	short := domain.Position{Side: domain.Sell, Entry: 100}
	// Filled and marked: measured from the market rather than the entry.
	ran := domain.Position{Side: domain.Buy, Entry: 100, Mark: 120}
	sank := domain.Position{Side: domain.Buy, Entry: 100, Mark: 90}
	shortRan := domain.Position{Side: domain.Sell, Entry: 100, Mark: 80}

	cases := []struct {
		name string
		pos  domain.Position
		tp   float64
		sl   float64
		bad  string
	}{
		{name: "a long with both levels the right way round", pos: long, tp: 110, sl: 90},
		{name: "a short with both levels the right way round", pos: short, tp: 90, sl: 110},
		{name: "clearing both is allowed", pos: long},
		{name: "only a stop is allowed", pos: long, sl: 90},

		{name: "a long target below the entry", pos: long, tp: 90, sl: 80, bad: "target has to be above"},
		{name: "a long stop above the entry", pos: long, tp: 110, sl: 105, bad: "stop has to be below"},
		{name: "a short target above the entry", pos: short, tp: 110, sl: 120, bad: "target has to be below"},
		{name: "a short stop below the entry", pos: short, tp: 90, sl: 95, bad: "stop has to be above"},
		{name: "a stop exactly on the entry", pos: long, sl: 100, bad: "stop has to be below"},

		// A long that has run can lock in a stop above its entry, and one under
		// water can take profit below it. Neither may cross the market.
		{name: "a long that has run locks in a stop above the entry", pos: ran, tp: 130, sl: 110},
		{name: "a long under water takes profit below the entry", pos: sank, tp: 95, sl: 80},
		{name: "a short that has run locks in a stop below the entry", pos: shortRan, tp: 70, sl: 90},
		{name: "a long stop above the market", pos: ran, sl: 125, bad: "stop has to be below the market"},
		{name: "a long target below the market", pos: sank, tp: 85, bad: "target has to be above the market"},
	}

	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			err := checkLevels(c.pos, c.tp, c.sl)
			if c.bad == "" {
				if err != nil {
					t.Fatalf("checkLevels: %v", err)
				}
				return
			}
			if err == nil {
				t.Fatalf("checkLevels allowed tp=%v sl=%v on a %s", c.tp, c.sl, c.pos.Side)
			}
			if !strings.Contains(err.Error(), c.bad) {
				t.Fatalf("error = %q, want it to mention %q", err, c.bad)
			}
		})
	}
}

// A position with no entry price is one nothing can be measured against.
func TestCheckLevelsNeedsAnEntry(t *testing.T) {
	if err := checkLevels(domain.Position{Side: domain.Buy}, 110, 90); err == nil {
		t.Fatal("levels were checked against an entry of zero")
	}
}

// account.Snapshot is what positionOn reads; this pins the shape it expects.
func TestPositionOnReadsTheSnapshot(t *testing.T) {
	snap := account.Snapshot{Positions: []domain.Position{
		{Symbol: "ETHUSDT", Qty: 1},
		{Symbol: "BTCUSDT", Qty: 0},
	}}
	if positionOn(snap, "ETHUSDT") != true {
		t.Error("a live position was not seen")
	}
	if positionOn(snap, "BTCUSDT") != false {
		t.Error("a flat market was read as a position")
	}
	if positionOn(snap, "SOLUSDT") != false {
		t.Error("a market with no row at all was read as a position")
	}
}
