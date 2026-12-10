package server

import (
	"context"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
)

// A closed candle reaches a tab that is behind, rather than being dropped with
// the quotes and books around it.
//
// Those are superseded a moment later; a closed candle is not. The feed never
// sends it again, the next candle the tab gets is the one after, and the chart
// fills the bars in between flat at the last close. Found on a live
// chart: a tab left in the background came back to a long flat run
// of doji with VWAP drawn level across it.
func TestAClosedCandleWaitsForRoomWhenTheTabIsBehind(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	s := &session{updates: make(chan feed.Update, 1)}
	s.updates <- feed.Update{Kind: "quote"} // the tab is behind

	ch := make(chan feed.Update, 4)
	ch <- feed.Update{Kind: "candle", Interval: "1m", Final: true, Bar: &candles.Bar{OpenMS: 60_000}}
	close(ch)

	done := make(chan struct{})
	go func() {
		s.pump(ctx, ch, domain.Interval("1m"))
		close(done)
	}()

	select {
	case <-done:
		t.Fatal("the pump finished with the queue full; the closed candle was dropped")
	case <-time.After(200 * time.Millisecond):
	}

	<-s.updates // room, as the write loop would make it
	select {
	case u := <-s.updates:
		if u.Kind != "candle" || !u.Final {
			t.Fatalf("queued %q final=%v, want the closed candle", u.Kind, u.Final)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the closed candle never reached the queue once there was room")
	}
}
