package feed

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// streamingMarket is a venue whose socket pushes its own forming candles.
type streamingMarket struct{ scriptedMarket }

func (m *streamingMarket) StreamsCandles() bool { return true }

func candleEv(openMS int64, close, vol float64, n int) domain.Event {
	return domain.Event{Kind: domain.EventCandle, Candle: &domain.Candle{
		Interval: domain.I1m, OpenMS: openMS,
		Open: 1.5, High: 1.6, Low: 1.4, Close: close, Volume: vol, Trades: n,
	}}
}

// Hyperliquid pushes the forming candle, its own figures, on every trade. They
// replace a REST refresh that cost the IP 20 weight per interval per coin and
// made a range chart wait seventy seconds behind it, so the bar on screen has
// to take them: the venue's volume, not what this socket happened to fold.
func TestAStreamedCandleCorrectsTheFormingBar(t *testing.T) {
	const minute = int64(60_000)
	f := feedOn(events("hyperliquid",
		candleEv(10*minute, 1.55, 100, 3),
		candleEv(10*minute, 1.56, 120, 4),
	))
	got := drain(t, f, func() {
		f.onMessage([]byte("a"), 10*minute+1000)
		f.onMessage([]byte("b"), 10*minute+2000)
	})
	var last *Update
	for i := range got {
		if got[i].Kind == "candle" && !got[i].Final {
			last = &got[i]
		}
	}
	if last == nil || last.Bar.Volume != 120 || last.Bar.Close != 1.56 || last.Bar.OpenMS != 10*minute {
		t.Fatalf("forming bar %+v, want the venue's 120 at 1.56", last)
	}
}

// The last frame of a candle is its final state. When the next candle starts,
// that is published as the closed bar, which is the repair the REST refresh
// used to make for whatever the socket missed.
func TestTheNextCandleClosesThePreviousOneAtTheVenuesFigures(t *testing.T) {
	const minute = int64(60_000)
	f := feedOn(events("hyperliquid",
		candleEv(10*minute, 1.56, 120, 4),
		candleEv(11*minute, 1.57, 5, 1),
	))
	got := drain(t, f, func() {
		f.onMessage([]byte("a"), 10*minute+1000)
		f.onMessage([]byte("b"), 11*minute+1000)
	})
	var closed *Update
	for i := range got {
		if got[i].Kind == "candle" && got[i].Final {
			closed = &got[i]
		}
	}
	if closed == nil || closed.Bar.OpenMS != 10*minute || closed.Bar.Volume != 120 {
		t.Fatalf("closed bar %+v, want the 10th minute at the venue's 120", closed)
	}
}

// A venue that streams its candles is not refreshed from REST on a timer, nor
// when a chart opens. A reconnect still asks, because what it missed is not
// in any frame.
func TestAStreamingVenueIsNotRefreshedOnATimer(t *testing.T) {
	if timedReseed(&streamingMarket{}) {
		t.Error("a venue streaming its candles is refreshed on a timer")
	}
	if !timedReseed(&scriptedMarket{}) {
		t.Error("a venue that does not stream its candles lost its refresh")
	}
}
