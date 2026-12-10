package feed

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
)

// stalledMarket ticks in cents and never answers a candle request until the
// caller gives up, which is what a request waiting on a drained venue budget
// looks like from here.
type stalledMarket struct {
	scriptedMarket
	asked chan struct{}
}

func (m *stalledMarket) Instruments(context.Context) ([]domain.Instrument, error) {
	return []domain.Instrument{{Symbol: "BTCUSDT", TickSize: 0.01}}, nil
}

func (m *stalledMarket) Klines(ctx context.Context, _ domain.Symbol, _ domain.Interval, _ int, _, _ int64) ([]candles.Bar, error) {
	select {
	case m.asked <- struct{}{}:
	default:
	}
	<-ctx.Done()
	return nil, ctx.Err()
}

// A range pane that moves on while its history is in flight must not leave an
// empty aggregator behind for the next pane to join.
//
// seedRange reads a failed fetch as a thin market and returns what it has,
// which after a cancel is nothing. Installed, that nothing is the chart every
// later pane on the same span opens on, filling one bar at a time.
func TestACancelledRangeSeedInstallsNothing(t *testing.T) {
	m := &stalledMarket{scriptedMarket: scriptedMarket{venue: domain.Hyperliquid}, asked: make(chan struct{}, 1)}
	f := feedOn(m)
	iv := domain.Interval("100r")

	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() {
		_, err := f.HoldRange(ctx, iv)
		done <- err
	}()

	select {
	case <-m.asked:
	case <-time.After(2 * time.Second):
		t.Fatal("the seed never asked the venue for anything")
	}
	cancel()

	select {
	case err := <-done:
		if !errors.Is(err, context.Canceled) {
			t.Fatalf("a cancelled seed returned %v, want context.Canceled", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a cancelled seed did not return")
	}

	f.mu.RLock()
	_, installed := f.aggs[iv]
	refs := f.rangeRefs[iv]
	f.mu.RUnlock()
	if installed || refs != 0 {
		t.Fatalf("a cancelled seed left an aggregator behind: installed=%v refs=%d", installed, refs)
	}
}

// Measured on ZEC on Hyperliquid, 2026-10-01, whose minute moved a median of
// $2.10: a $50 span walked out of 1m, 5m and 15m candles was 8, 29 and 101
// bars, and each of those was a request worth 45 of the IP's 1200 a minute
// before the ladder went on to the hour candles anyway.
func TestTheLadderSkipsRungsThatCannotFillAChart(t *testing.T) {
	probe := make([]candles.Bar, 60)
	for i := range probe {
		probe[i] = candles.Bar{Open: 1394, High: 1395.05, Low: 1392.95, Close: 1394}
	}
	for _, c := range []struct {
		span float64
		want string
	}{
		{50, "1m,1h,4h,1d"},
		{20, "1m,5m,15m,1h,4h,1d"},
		{500, "1m,1d"},
	} {
		if got := ivs(rungsWorthAsking(c.span, probe)); got != c.want {
			t.Errorf("$%v span: %s, want %s", c.span, got, c.want)
		}
	}
	if got := ivs(rungsWorthAsking(50, nil)); got != ivs(rangeSeedLadder) {
		t.Errorf("with nothing to size the market by: %s, want the whole ladder", got)
	}
}

func ivs(l []domain.Interval) string {
	s := make([]string, len(l))
	for i, iv := range l {
		s[i] = string(iv)
	}
	return strings.Join(s, ",")
}
