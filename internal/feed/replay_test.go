package feed

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func tradesEv(atMS ...int64) domain.Event {
	out := make([]domain.Trade, 0, len(atMS))
	for _, at := range atMS {
		out = append(out, domain.Trade{Symbol: "BTCUSDT", Price: 1.5, Qty: 0.1, AtMS: at})
	}
	return domain.Event{Kind: domain.EventTrade, Trades: out}
}

// Hyperliquid answers a trades subscription with the last thirty prints, and on
// a quiet market those reach back minutes: 570 seconds on xyz:GOLD, measured.
// Folded as live, the oldest of them opened a bar for a candle the feed never
// saw start, with only its last few prints in it, and that bar went out as
// final over the full one the chart had from REST. Seen on GOLDUSDC 5m at
// 11:10 UTC: 0.226 traded on one tab, 18.224 on the venue and the other tab.
func TestTradesStampedBeforeTheSocketOpenedAreNotFolded(t *testing.T) {
	const minute = int64(60_000)
	f := feedOn(events("hyperliquid",
		// The replay: prints from the 10th and 11th minutes.
		tradesEv(10*minute+50_000, 10*minute+55_000, 11*minute+20_000),
		// Live, after the open.
		tradesEv(12*minute+3_000),
	))
	f.markOpen(12*minute + 2_000)
	got := drain(t, f, func() {
		f.onMessage([]byte("replay"), 12*minute+2_100)
		f.onMessage([]byte("live"), 12*minute+3_050)
	})
	for _, u := range got {
		if u.Kind == "candle" && u.Bar.OpenMS < 12*minute {
			t.Fatalf("published a bar for minute %d from replayed prints: %+v", u.Bar.OpenMS/minute, u.Bar)
		}
	}
	if f.haveSkew && f.skewMS > 1_000 {
		t.Fatalf("clock learned from replayed prints: skew %dms", f.skewMS)
	}
}

// The replay check is no check before the socket has opened, which is every
// test that drives onMessage directly, and a print stamped after the open is
// live however late it arrives.
func TestLiveTradesAreFoldedAroundTheOpen(t *testing.T) {
	const minute = int64(60_000)
	f := feedOn(events("hyperliquid", tradesEv(12*minute+1_000)))
	// A clock a few seconds ahead of the venue's: the print happened after
	// the open, but is stamped before this machine's time of it.
	f.markOpen(12*minute + 3_000)
	got := drain(t, f, func() { f.onMessage([]byte("live"), 12*minute+3_500) })
	var formed bool
	for _, u := range got {
		if u.Kind == "candle" && u.Bar.OpenMS == 12*minute {
			formed = true
		}
	}
	if !formed {
		t.Fatal("a print within the grace of the open was dropped")
	}
}
