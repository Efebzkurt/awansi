package hyperliquid

import (
	"bufio"
	"errors"
	"os"
	"path/filepath"
	"testing"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/domain"
)

// fixture reads frames captured from the live venue by
// `awansictl probe streams --venue hyperliquid --capture internal/exchange/testdata`.
func fixture(t *testing.T, name string) [][]byte {
	t.Helper()
	f, err := os.Open(filepath.Join("..", "testdata", name))
	if err != nil {
		t.Skipf("fixture %s not captured: %v", name, err)
	}
	defer f.Close()

	var out [][]byte
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 0, 1<<20), 8<<20)
	for sc.Scan() {
		if len(sc.Bytes()) > 0 {
			out = append(out, append([]byte(nil), sc.Bytes()...))
		}
	}
	if err := sc.Err(); err != nil {
		t.Fatal(err)
	}
	if len(out) == 0 {
		t.Skipf("fixture %s is empty", name)
	}
	return out
}

const nowMS = int64(1790818000000)

// Every print in a frame comes out, named the way the rest of the terminal
// names the market, with the aggressor read the right way round.
func TestDecodeTradesFromCapturedFrames(t *testing.T) {
	frames := fixture(t, "hyperliquid__trades.jsonl")
	rows := 0
	for _, raw := range frames {
		ev, err := Decode(raw, nowMS)
		if err != nil {
			t.Fatal(err)
		}
		if ev.Kind != domain.EventTrade || len(ev.Trades) == 0 {
			t.Fatalf("kind %q with %d trades from %s", ev.Kind, len(ev.Trades), raw)
		}
		for _, tr := range ev.Trades {
			if tr.Symbol != "BTCUSDC" || tr.Price <= 0 || tr.Qty <= 0 || tr.AtMS <= 0 {
				t.Fatalf("bad trade %+v", tr)
			}
		}
		rows += len(ev.Trades)
	}
	if rows <= len(frames) {
		t.Errorf("%d trades from %d frames; the capture batches several per frame and every row has to come out", rows, len(frames))
	}
}

// B is a buyer lifting the ask, so the resting side was a seller. Reading it
// backwards colours every print on the tape the wrong way.
func TestTradeSideIsTheAggressor(t *testing.T) {
	buy := []byte(`{"channel":"trades","data":[{"coin":"BTC","side":"B","px":"83658.0","sz":"0.1","time":1,"tid":1}]}`)
	sell := []byte(`{"channel":"trades","data":[{"coin":"BTC","side":"A","px":"83657.0","sz":"0.1","time":1,"tid":2}]}`)
	b, _ := Decode(buy, nowMS)
	s, _ := Decode(sell, nowMS)
	if b.Trades[0].BuyerMaker {
		t.Error("a B print was read as the buyer resting")
	}
	if !s.Trades[0].BuyerMaker {
		t.Error("an A print was read as the seller resting")
	}
	// The venue's id rides along, which is how the tape tells a print sent
	// twice from two prints.
	if b.Trades[0].ID != 1 || s.Trades[0].ID != 2 {
		t.Errorf("ids %d %d, want the tids 1 and 2", b.Trades[0].ID, s.Trades[0].ID)
	}
}

// The full book replaces the one held; the fast book restates its top five.
func TestDecodeBookFromCapturedFrames(t *testing.T) {
	for _, c := range []struct {
		file   string
		levels int
		top    bool
	}{
		{"hyperliquid__l2Book.jsonl", BookLevels, false},
		{"hyperliquid__l2Book_fast.jsonl", FastLevels, true},
	} {
		for _, raw := range fixture(t, c.file) {
			ev, err := Decode(raw, nowMS)
			if err != nil {
				t.Fatal(err)
			}
			d := ev.Book
			if ev.Kind != domain.EventBookDelta || d == nil {
				t.Fatalf("%s: kind %q", c.file, ev.Kind)
			}
			if d.Top != c.top || d.Snapshot == c.top {
				t.Errorf("%s: top %v snapshot %v, want top %v", c.file, d.Top, d.Snapshot, c.top)
			}
			if len(d.Bids) != c.levels || len(d.Asks) != c.levels {
				t.Errorf("%s: %d bids and %d asks, want %d of each", c.file, len(d.Bids), len(d.Asks), c.levels)
			}
			if d.Bids[0].Price >= d.Asks[0].Price {
				t.Errorf("%s: crossed book: bid %v ask %v", c.file, d.Bids[0].Price, d.Asks[0].Price)
			}
			if d.Bids[0].Price <= d.Bids[1].Price || d.Asks[0].Price >= d.Asks[1].Price {
				t.Errorf("%s: levels did not arrive best first", c.file)
			}
		}
	}
}

func TestDecodeTouchFromCapturedFrames(t *testing.T) {
	for _, raw := range fixture(t, "hyperliquid__bbo.jsonl") {
		ev, err := Decode(raw, nowMS)
		if err != nil {
			t.Fatal(err)
		}
		q := ev.Quote
		if ev.Kind != domain.EventQuote || q == nil || q.Symbol != "BTCUSDC" {
			t.Fatalf("kind %q from %s", ev.Kind, raw)
		}
		if q.Bid <= 0 || q.Ask <= q.Bid || q.BidQty <= 0 || q.AskQty <= 0 {
			t.Errorf("bad touch %+v", q)
		}
	}
}

// A side with nothing resting arrives as null, and a null is not a price of
// zero.
func TestAnEmptySideOfTheTouchIsNotAQuote(t *testing.T) {
	ev, err := Decode([]byte(`{"channel":"bbo","data":{"coin":"BTC","time":1,"bbo":[null,{"px":"1","sz":"1","n":1}]}}`), nowMS)
	if err != nil {
		t.Fatal(err)
	}
	if ev.Quote != nil {
		t.Errorf("a one-sided touch became a quote: %+v", ev.Quote)
	}
}

// Funding is hourly here, and says so.
func TestDecodeFundingFromCapturedFrames(t *testing.T) {
	for _, raw := range fixture(t, "hyperliquid__activeAssetCtx.jsonl") {
		ev, err := Decode(raw, nowMS)
		if err != nil {
			t.Fatal(err)
		}
		f := ev.Funding
		if ev.Kind != domain.EventFunding || f == nil || f.Symbol != "BTCUSDC" {
			t.Fatalf("kind %q from %s", ev.Kind, raw)
		}
		if f.IntervalH != 1 {
			t.Errorf("interval %v hours, want 1: an hourly rate read as an eight-hour one looks eight times cheaper", f.IntervalH)
		}
		if f.Mark <= 0 {
			t.Error("no mark on the funding")
		}
		// The funding widget's figures, off the same frame.
		if f.OpenInterest != 35061.70814 || f.Oracle != 83668.1 || f.PrevDay != 83382 || f.DayVolume < 2.9e9 {
			t.Errorf("open interest %v, oracle %v, prev day %v, volume %v: want the frame's",
				f.OpenInterest, f.Oracle, f.PrevDay, f.DayVolume)
		}
		if f.NextMS <= nowMS || f.NextMS%3_600_000 != 0 || f.NextMS-nowMS > 3_600_000 {
			t.Errorf("next funding %d is not the top of the next hour after %d", f.NextMS, nowMS)
		}
	}
}

// A refusal comes back as an error carrying the venue's words, never as an
// acknowledgement.
func TestAnErrorFrameIsAnError(t *testing.T) {
	_, err := Decode([]byte(`{"channel":"error","data":"Invalid subscription"}`), nowMS)
	if !errors.Is(err, ErrRefused) {
		t.Fatalf("got %v, want ErrRefused", err)
	}
	ev, err := Decode([]byte(`{"channel":"subscriptionResponse","data":{"method":"subscribe"}}`), nowMS)
	if err != nil || ev.Kind != domain.EventAck {
		t.Errorf("a subscription answer read as %q, %v", ev.Kind, err)
	}
	ev, err = Decode([]byte(`{"channel":"pong"}`), nowMS)
	if err != nil || ev.Kind != domain.EventAck {
		t.Errorf("a pong read as %q, %v", ev.Kind, err)
	}
}

// The rounded books carry no word of how they were rounded, so it is read off
// their prices. Captured at one moment on BTC alongside the exact book; the
// two-figure one runs past 100,000 on the ask and stays in thousands there,
// so the width is the frame's and not each level's.
func TestDecodeRoundedBooks(t *testing.T) {
	for _, c := range []struct {
		file string
		band float64
	}{
		{"hyperliquid__l2Book_moment_full.jsonl", 0},
		{"hyperliquid__l2Book_sig4.jsonl", 10},
		{"hyperliquid__l2Book_sig3.jsonl", 100},
		{"hyperliquid__l2Book_sig2.jsonl", 1000},
	} {
		for _, raw := range fixture(t, c.file) {
			ev, err := Decode(raw, nowMS)
			if err != nil {
				t.Fatal(err)
			}
			d := ev.Book
			if d == nil {
				t.Fatalf("%s: kind %q", c.file, ev.Kind)
			}
			if d.Band != c.band {
				t.Errorf("%s: read as bands of %v, want %v", c.file, d.Band, c.band)
			}
			if c.band > 0 && (d.Snapshot || d.Top) {
				t.Errorf("%s: a rounded book was read as snapshot %v top %v", c.file, d.Snapshot, d.Top)
			}
		}
	}
}

// All four books of one moment, laid into one: best first on both sides, no
// price twice, and as deep as the coarsest of them.
func TestRoundedBooksMergeIntoOneLadder(t *testing.T) {
	m := book.NewMaintainer("BTCUSDC", &book.SnapshotSequencer{})
	for _, f := range []string{
		"hyperliquid__l2Book_moment_full.jsonl", "hyperliquid__l2Book_sig4.jsonl",
		"hyperliquid__l2Book_sig3.jsonl", "hyperliquid__l2Book_sig2.jsonl",
	} {
		for _, raw := range fixture(t, f) {
			ev, err := Decode(raw, nowMS)
			if err != nil || ev.Book == nil {
				t.Fatalf("%s: %v", f, err)
			}
			m.Apply(*ev.Book)
		}
	}
	bids, asks := m.Depth(1000)
	// The touch is the exact book's, not a rounded one's.
	if len(bids) == 0 || len(asks) == 0 || bids[0].Price != 83869 || asks[0].Price != 83870 {
		t.Fatalf("touch %v / %v, want the exact 83869 / 83870", bids, asks)
	}
	for i := 1; i < len(bids); i++ {
		if bids[i].Price >= bids[i-1].Price {
			t.Fatalf("bids out of order at %d: %v then %v", i, bids[i-1].Price, bids[i].Price)
		}
	}
	for i := 1; i < len(asks); i++ {
		if asks[i].Price <= asks[i-1].Price {
			t.Fatalf("asks out of order at %d: %v then %v", i, asks[i-1].Price, asks[i].Price)
		}
	}
	// The exact book alone reaches about $20 of BTC; the two-figure one
	// reaches thousands.
	if len(bids) == 0 || bids[0].Price-bids[len(bids)-1].Price < 10_000 {
		t.Errorf("bids reach %v..%v, want the rounded depth", bids[0].Price, bids[len(bids)-1].Price)
	}
	if len(asks) == 0 || asks[len(asks)-1].Price-asks[0].Price < 10_000 {
		t.Errorf("asks reach %v..%v, want the rounded depth", asks[0].Price, asks[len(asks)-1].Price)
	}
}

// A candle frame as the live venue sent it on 2026-10-02: the venue's own
// figures for the forming candle, read the way a candleSnapshot row is.
func TestDecodeACandleFrame(t *testing.T) {
	raw := []byte(`{"channel":"candle","data":{"t":1790923920000,"T":1790923979999,"s":"XRP","i":"1m","o":"1.5244","c":"1.5237","h":"1.5246","l":"1.5236","v":"209.0","n":4}}`)
	ev, err := Decode(raw, 1)
	if err != nil {
		t.Fatal(err)
	}
	c := ev.Candle
	if ev.Kind != domain.EventCandle || c == nil {
		t.Fatalf("event %+v, want a candle", ev)
	}
	if c.Interval != domain.I1m || c.OpenMS != 1790923920000 || c.Close != 1.5237 || c.Volume != 209 || c.Trades != 4 {
		t.Errorf("candle %+v", *c)
	}
	if c.QuoteVolume <= 0 {
		t.Error("no quote volume, which the VWAP is built from")
	}
}

// Each charted coin follows the venue's candle for every interval the feed
// folds, which is what lets the feed drop its REST refresh.
func TestEveryFoldedIntervalIsStreamed(t *testing.T) {
	want := map[string]bool{"1m": true, "5m": true, "15m": true, "1h": true, "4h": true, "1d": true}
	for _, s := range marketSubs("XRP") {
		if s["type"] == "candle" {
			delete(want, s["interval"].(string))
		}
	}
	if len(want) > 0 {
		t.Errorf("not streamed: %v", want)
	}
	if !(&Market{}).StreamsCandles() {
		t.Error("the market does not say it streams its candles")
	}
}
