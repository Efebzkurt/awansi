package feed

import (
	"context"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
)

// heldMarket serves candles, holding the first request open until the test
// lets it go: a history fetch waiting on the venue budget while the socket
// keeps printing.
type heldMarket struct {
	scriptedMarket
	asked   chan struct{}
	release chan struct{}
	held    bool
}

func (m *heldMarket) Instruments(context.Context) ([]domain.Instrument, error) {
	return []domain.Instrument{{Symbol: "SEAMUSDC", TickSize: 0.01}}, nil
}

func (m *heldMarket) Klines(ctx context.Context, _ domain.Symbol, _ domain.Interval, _ int, _, _ int64) ([]candles.Bar, error) {
	if !m.held {
		m.held = true
		m.asked <- struct{}{}
		select {
		case <-m.release:
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	return m.klines, nil
}

// After a daemon restart every range chart jumped where its history met the
// live feed, because the prints that arrived while the history was being
// fetched were dropped. They are folded in now, and the join says it follows a
// gap, because a history walked out of candles cannot prove there was none.
func TestARangeChartRunsFromItsHistoryIntoTheSocket(t *testing.T) {
	m := &heldMarket{
		scriptedMarket: scriptedMarket{venue: domain.Hyperliquid, klines: []candles.Bar{
			{OpenMS: 0, Open: 100, High: 104, Low: 99, Close: 103, Volume: 5},
			{OpenMS: 60_000, Open: 103, High: 108, Low: 102, Close: 107, Volume: 5},
		}},
		asked:   make(chan struct{}, 1),
		release: make(chan struct{}),
	}
	// A symbol of its own, so the shared candle cache holds nothing for it.
	f := New(Config{Market: m, Symbol: "SEAMUSDC", Intervals: []domain.Interval{domain.I1m}, Log: quiet()})
	iv := domain.Interval("100r")

	done := make(chan error, 1)
	go func() {
		_, err := f.HoldRange(context.Background(), iv)
		done <- err
	}()
	select {
	case <-m.asked:
	case <-time.After(2 * time.Second):
		t.Fatal("the seed never asked for candles")
	}
	during := []domain.Trade{
		{Symbol: "SEAMUSDC", Price: 107.10, Qty: 2, AtMS: 200_000},
		{Symbol: "SEAMUSDC", Price: 107.30, Qty: 3, AtMS: 200_004},
	}
	for _, tr := range during {
		tr := tr
		f.foldTrade(&tr)
	}
	close(m.release)
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("the seed did not finish")
	}

	f.mu.RLock()
	a, ok := f.aggs[iv].(*candles.RangeAggregator)
	f.mu.RUnlock()
	if !ok {
		t.Fatal("no range aggregator installed")
	}
	fb := a.Forming()
	if fb == nil || fb.Close != 107.30 {
		t.Fatalf("forming bar %+v: the prints that arrived during the seed are not on the chart", fb)
	}
	if !fb.Gapped {
		t.Error("the join is drawn as continuous, and nothing proves it is")
	}
}

// tickedMarket is a scripted market that ticks in cents.
type tickedMarket struct{ scriptedMarket }

func (m *tickedMarket) Instruments(context.Context) ([]domain.Instrument, error) {
	return []domain.Instrument{{Symbol: "STUBUSDC", TickSize: 0.01}}, nil
}

// A range chart opened mid minute began on stubs: the minute still forming was
// walked as history, stamped to its end, past the present, and the live prints
// of that same minute were then folded over it. Three short bars on BTC at
// forty dollars, each time a range size was first opened.
func TestARangeHistoryLeavesTheFormingCandleToTheTape(t *testing.T) {
	now := time.Now().UnixMilli()
	minute := domain.I1m.StepMS()
	open := now - now%minute
	m := &tickedMarket{scriptedMarket{venue: domain.Hyperliquid, klines: []candles.Bar{
		{OpenMS: open - 2*minute, Open: 100, High: 104, Low: 99, Close: 103, Volume: 5},
		{OpenMS: open - minute, Open: 103, High: 108, Low: 102, Close: 107, Volume: 5},
		// Forming: still moving, and its walk would reach 130.
		{OpenMS: open, Open: 107, High: 130, Low: 106, Close: 129, Volume: 5},
	}}}
	f := New(Config{Market: m, Symbol: "STUBUSDC", Intervals: []domain.Interval{domain.I1m}, Log: quiet()})
	iv := domain.Interval("100r")
	if _, err := f.HoldRange(context.Background(), iv); err != nil {
		t.Fatal(err)
	}
	f.mu.RLock()
	a := f.aggs[iv].(*candles.RangeAggregator)
	f.mu.RUnlock()

	// It ends where the last finished minute closed, which is where the
	// forming one opened.
	if a.LastMS() > open {
		t.Errorf("history reaches %d, into the minute still forming from %d", a.LastMS(), open)
	}
	for _, b := range a.History(0) {
		if b.High > 108 {
			t.Errorf("a history bar %+v walked the forming candle", b)
		}
	}
}

func TestBridgedJoinsACoarseRungToTheMinutes(t *testing.T) {
	m1, m5 := domain.I1m.StepMS(), domain.I5m.StepMS()
	now := 20*m1 + 30_000
	rung := []candles.Bar{{OpenMS: 0}, {OpenMS: m5}, {OpenMS: 2 * m5}, {OpenMS: 3 * m5}, {OpenMS: 4 * m5}}
	var minutes []candles.Bar
	for i := int64(10); i <= 20; i++ {
		minutes = append(minutes, candles.Bar{OpenMS: i * m1})
	}
	got := bridged(rung, m5, minutes, now)
	// The rung's last finished candle opens at 15m and closes at 20m; the
	// candle at 20m, either size, is still forming.
	var opens []int64
	for _, b := range got {
		opens = append(opens, b.OpenMS/m1)
	}
	want := []int64{0, 5, 10, 15}
	if len(opens) != len(want) {
		t.Fatalf("opens %v, want %v", opens, want)
	}
	for i := range want {
		if opens[i] != want[i] {
			t.Fatalf("opens %v, want %v", opens, want)
		}
	}

	// A minute later the 20m minute has closed and bridges the rung's end.
	got = bridged(rung, m5, minutes, now+m1)
	if last := got[len(got)-1].OpenMS / m1; len(got) != 5 || last != 20 {
		t.Errorf("got %d candles ending at minute %d, want the 20m minute after the rung", len(got), last)
	}

	// Minutes that do not reach back to the rung's end are left off: a hole
	// between them would be walked as if the market jumped.
	if got := bridged(rung, m5, []candles.Bar{{OpenMS: 21 * m1}}, 23*m1); len(got) != 4 {
		t.Errorf("bridged across a hole: %d candles", len(got))
	}
}
