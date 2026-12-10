package account

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// chartFakeArchive is the archive with the kept charts in memory.
type chartFakeArchive struct {
	*positionFakeArchive
	mu     sync.Mutex
	charts map[string][]byte
	saves  int
}

func (a *chartFakeArchive) PositionChart(_ context.Context, _ uuid.UUID, _ domain.Venue, id string) ([]byte, bool, error) {
	a.mu.Lock()
	defer a.mu.Unlock()
	c, ok := a.charts[id]
	return c, ok, nil
}

func (a *chartFakeArchive) SavePositionChart(_ context.Context, _ uuid.UUID, _ domain.Venue, _ domain.Symbol, id string, chart []byte, _ int64) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.saves++
	if _, ok := a.charts[id]; !ok {
		a.charts[id] = chart
	}
	return nil
}

// venueCandles is the venue's candles, counting each time it is asked.
type venueCandles struct {
	asked []domain.Interval
}

func (v *venueCandles) read(_ context.Context, _ domain.Symbol, iv domain.Interval, start int64, limit int) ([]candles.Bar, error) {
	v.asked = append(v.asked, iv)
	step := iv.StepMS()
	out := make([]candles.Bar, 0, limit)
	for i := 0; i < limit; i++ {
		out = append(out, candles.Bar{OpenMS: start + int64(i)*step, Open: 100, High: 101, Low: 99, Close: 100})
	}
	return out, nil
}

func withCharts(t *testing.T, trades ...domain.TradeRecord) (*Account, *chartFakeArchive) {
	t.Helper()
	a, _, pa := withPositions(t)
	for _, tr := range trades {
		pa.trades[string(tr.Symbol)+":"+tr.ID] = tr
	}
	ca := &chartFakeArchive{positionFakeArchive: pa, charts: map[string][]byte{}}
	a.archive = ca
	return a, ca
}

// A position held for minutes is drawn in minutes, one held for weeks in
// something larger, each with room either side, and never in more candles
// than a chart can show.
func TestTheChartSizeFollowsHowLongThePositionWasHeld(t *testing.T) {
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC).UnixMilli()
	cases := []struct {
		held time.Duration
		want domain.Interval
	}{
		{10 * time.Minute, domain.I1m},
		{3 * time.Hour, domain.I3m},
		{2 * 24 * time.Hour, domain.I30m},
		{15 * 24 * time.Hour, domain.I4h},
		{50 * 24 * time.Hour, domain.I12h},
	}
	for _, c := range cases {
		// Closed at least a day ago, and at least as long ago as it was held,
		// so the room after the close is history too.
		closed := now - max(24*3600e3, c.held.Milliseconds())
		opened := closed - c.held.Milliseconds()
		iv, from, to, whole, ok := chartWindow(opened, closed, now)
		if !ok || iv != c.want {
			t.Fatalf("held %v: drawn in %q, want %q", c.held, iv, c.want)
		}
		if from >= opened || to <= closed {
			t.Fatalf("held %v: window %d..%d leaves no room around %d..%d", c.held, from, to, opened, closed)
		}
		if n := (to-from)/iv.StepMS() + 1; n > 200 {
			t.Fatalf("held %v: %d candles", c.held, n)
		}
		if !whole {
			t.Fatalf("held %v and long closed, but not whole", c.held)
		}
	}
}

// Hyperliquid serves the last five thousand candles of each size. A short
// position from months ago is drawn in a size it still has, not in minutes it
// no longer serves.
func TestAnOldPositionIsDrawnInASizeTheVenueStillKeeps(t *testing.T) {
	now := time.Date(2026, 11, 5, 12, 0, 0, 0, time.UTC).UnixMilli()
	closed := now - 60*24*3600e3
	iv, from, _, _, ok := chartWindow(closed-10*60e3, closed, now)
	if !ok {
		t.Fatal("no size reaches back sixty days")
	}
	if from < now-venueKeepsBars*iv.StepMS() {
		t.Fatalf("drawn in %q, which the venue no longer serves from %d", iv, from)
	}
	if iv == domain.I1m || iv == domain.I3m || iv == domain.I5m {
		t.Fatalf("drawn in %q, older than that size is kept", iv)
	}
}

// Closed a minute ago, the candles after the close do not exist yet, and the
// window is not whole.
func TestAJustClosedPositionIsNotWholeYet(t *testing.T) {
	now := time.Now().UnixMilli()
	_, _, to, whole, ok := chartWindow(now-5*60e3, now-60e3, now)
	if !ok || whole {
		t.Fatalf("ok %v whole %v", ok, whole)
	}
	if to > now {
		t.Fatalf("asked for a candle at %d, after now %d", to, now)
	}
}

// The first look reads the candles from the venue and keeps the chart; the
// next is the kept copy, and the venue is not asked again.
func TestAClosedPositionsChartIsKeptAndNotAskedForAgain(t *testing.T) {
	now := time.Now().UnixMilli()
	a, ar := withCharts(t,
		tr("1", now-3*3600e3, "BTCUSDC", domain.Buy, "1", "100", "0", "0.1", "0"),
		tr("2", now-2*3600e3, "BTCUSDC", domain.Buy, "1", "102", "1", "0.1", "0"),
		tr("3", now-1*3600e3, "BTCUSDC", domain.Sell, "2", "110", "2", "0.1", "18"),
		tr("4", now-30*60e3, "ETHUSDC", domain.Buy, "1", "3000", "0", "0.1", "0"),
	)
	v := &venueCandles{}

	first, err := a.PositionChart(context.Background(), "BTCUSDC", "3", v.read)
	if err != nil {
		t.Fatal(err)
	}
	if first.Kept || len(v.asked) != 1 || len(first.Bars) == 0 {
		t.Fatalf("first look: kept %v, asked %v, %d bars", first.Kept, v.asked, len(first.Bars))
	}
	if len(first.Fills) != 3 || first.Fills[0].Price != "100" || first.Fills[2].Side != domain.Sell {
		t.Fatalf("fills %+v, want the position's three and no other market's", first.Fills)
	}
	if first.EntryPrice != "101" || first.ClosePrice != "110" || first.Side != "long" {
		t.Fatalf("got %+v", first)
	}
	if ar.saves != 1 {
		t.Fatalf("kept %d times, want once", ar.saves)
	}

	again, err := a.PositionChart(context.Background(), "BTCUSDC", "3", v.read)
	if err != nil {
		t.Fatal(err)
	}
	if !again.Kept || len(v.asked) != 1 {
		t.Fatalf("second look: kept %v, venue asked %d times", again.Kept, len(v.asked))
	}
	if len(again.Bars) != len(first.Bars) || len(again.Fills) != 3 || again.Interval != first.Interval {
		t.Fatalf("the kept chart differs: %+v", again)
	}
}

// A chart whose last candle has not closed is drawn but not kept, so a
// half-formed candle is never frozen into it.
func TestAChartStillFormingIsNotKept(t *testing.T) {
	now := time.Now().UnixMilli()
	a, ar := withCharts(t,
		tr("1", now-4*60e3, "BTCUSDC", domain.Buy, "1", "100", "0", "0.1", "0"),
		tr("2", now-60e3, "BTCUSDC", domain.Sell, "1", "101", "1", "0.1", "1"),
	)
	v := &venueCandles{}
	for i := 0; i < 2; i++ {
		if _, err := a.PositionChart(context.Background(), "BTCUSDC", "2", v.read); err != nil {
			t.Fatal(err)
		}
	}
	if ar.saves != 0 || len(v.asked) != 2 {
		t.Fatalf("kept %d times, venue asked %d times", ar.saves, len(v.asked))
	}
}

// An id that is not a closed position, or is one on another market, is said
// to be missing rather than drawn as something else.
func TestAChartForNoSuchPositionIsRefused(t *testing.T) {
	now := time.Now().UnixMilli()
	a, _ := withCharts(t,
		tr("1", now-3*3600e3, "BTCUSDC", domain.Buy, "1", "100", "0", "0.1", "0"),
		tr("2", now-2*3600e3, "BTCUSDC", domain.Sell, "1", "101", "1", "0.1", "1"),
	)
	v := &venueCandles{}
	for _, c := range []struct {
		sym domain.Symbol
		id  string
	}{{"BTCUSDC", "9"}, {"ETHUSDC", "2"}, {"BTCUSDC", "1"}} {
		if _, err := a.PositionChart(context.Background(), c.sym, c.id, v.read); !errors.Is(err, ErrNoPosition) {
			t.Fatalf("%s %s: %v", c.sym, c.id, err)
		}
	}
	if len(v.asked) != 0 {
		t.Fatalf("the venue was asked for a position that is not there: %v", v.asked)
	}
}
