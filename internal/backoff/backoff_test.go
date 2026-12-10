package backoff

import (
	"testing"
	"time"
)

func TestBackoffDoublesToItsCeiling(t *testing.T) {
	b := Schedule{Start: time.Second, Max: 8 * time.Second}
	want := []time.Duration{1, 2, 4, 8, 8, 8}
	for i, w := range want {
		if got := b.Next(); got != w*time.Second {
			t.Errorf("attempt %d: got %s, want %s", i+1, got, w*time.Second)
		}
	}
}

func TestBackoffResetReturnsToStart(t *testing.T) {
	b := Schedule{Start: time.Second, Max: 60 * time.Second}
	b.Next()
	b.Next()
	b.Next()
	b.Reset()
	if got := b.Next(); got != time.Second {
		t.Errorf("after Reset got %s, want 1s", got)
	}
}

// A terminal holds several sockets to one venue. Without jitter a blip retries
// all of them on the same tick, which is how a reconnect becomes a thundering
// herd against the venue that just had trouble.
func TestBackoffAppliesJitterWithinBounds(t *testing.T) {
	for _, r := range []float64{0, 0.5, 0.999} {
		b := Schedule{Start: 4 * time.Second, Max: time.Minute, Jitter: 0.25,
			Rand: func() float64 { return r }}
		got := b.Next()
		lo, hi := 4*time.Second, 5*time.Second
		if got < lo || got >= hi {
			t.Errorf("rand=%v: got %s, want within [%s, %s)", r, got, lo, hi)
		}
	}
}

func TestBackoffZeroValueIsUsable(t *testing.T) {
	var b Schedule
	if got := b.Next(); got != time.Second {
		t.Errorf("zero value first delay = %s, want 1s", got)
	}
	for i := 0; i < 20; i++ {
		b.Next()
	}
	if got := b.Next(); got != 60*time.Second {
		t.Errorf("zero value ceiling = %s, want 60s", got)
	}
}
