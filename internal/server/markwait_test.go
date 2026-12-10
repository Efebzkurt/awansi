package server

import (
	"errors"
	"sync/atomic"
	"testing"
	"time"
)

// On 2026-11-29 an order on a market shown on a chart was refused with "open
// it on a chart": the tab's link to the daemon had gone quiet and the feed
// behind the chart had stopped. The order now asks for the price itself.

var errNoPrice = errors.New("There is no live price for BTCUSDC right now")

func TestAnOrderWaitsForAPriceNobodyWasReceiving(t *testing.T) {
	var watched, released atomic.Int32
	var arrived atomic.Bool
	now := func() (float64, error) {
		if arrived.Load() {
			return 59000, nil
		}
		return 0, errNoPrice
	}
	watch := func() func() {
		watched.Add(1)
		go func() { time.Sleep(20 * time.Millisecond); arrived.Store(true) }()
		return func() { released.Add(1) }
	}
	got, err := awaitMark(now, watch, time.Second, time.Millisecond, 50*time.Millisecond)
	if err != nil || got != 59000 {
		t.Fatalf("got %v, %v", got, err)
	}
	if watched.Load() != 1 {
		t.Errorf("watched %d times", watched.Load())
	}
	// Held a while for the next order, then let go.
	if released.Load() != 0 {
		t.Error("let go before the hold ran out")
	}
	time.Sleep(120 * time.Millisecond)
	if released.Load() != 1 {
		t.Errorf("released %d times after the hold", released.Load())
	}
}

func TestAPriceAlreadyHereAsksNothing(t *testing.T) {
	watch := func() func() { t.Fatal("asked the venue for a price already held"); return func() {} }
	got, err := awaitMark(func() (float64, error) { return 1, nil }, watch, time.Second, time.Millisecond, time.Millisecond)
	if err != nil || got != 1 {
		t.Fatalf("got %v, %v", got, err)
	}
}

func TestAPriceThatNeverComesIsStillRefused(t *testing.T) {
	start := time.Now()
	_, err := awaitMark(func() (float64, error) { return 0, errNoPrice },
		func() func() { return func() {} }, 40*time.Millisecond, time.Millisecond, time.Millisecond)
	if !errors.Is(err, errNoPrice) {
		t.Fatalf("err %v", err)
	}
	if time.Since(start) < 40*time.Millisecond {
		t.Error("gave up before the wait was out")
	}
}

func TestAVenueWithNoMarkBoardRefusesAtOnce(t *testing.T) {
	_, err := awaitMark(func() (float64, error) { return 0, errNoPrice }, nil, time.Hour, time.Millisecond, time.Hour)
	if !errors.Is(err, errNoPrice) {
		t.Fatalf("err %v", err)
	}
}
