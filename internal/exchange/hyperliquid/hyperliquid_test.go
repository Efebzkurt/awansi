package hyperliquid

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// The weight budget is real time against a real allowance, and these tests
// spend thousands of weight against a fake. They get a bucket that never runs
// dry, and the budget's own arithmetic is tested on its own.
func TestMain(m *testing.M) {
	Budget = NewBucket(1e12, 1e12)
	os.Exit(m.Run())
}

// The bucket waits for weight it does not have, and a charge made after the
// fact is paid for by the next caller.
func TestTheBudgetWaitsAndCarriesLateCharges(t *testing.T) {
	now := time.Unix(0, 0)
	b := NewBucket(600, 10) // ten a second
	b.now = func() time.Time { return now }
	b.last = now
	ctx := context.Background()

	if err := b.Take(ctx, 10); err != nil {
		t.Fatal(err)
	}
	b.Spend(5)
	short, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if err := b.Take(short, 1); err == nil {
		t.Fatal("an empty bucket in debt handed out weight")
	}
	now = now.Add(time.Second) // ten more, five of them owed
	if err := b.Take(ctx, 5); err != nil {
		t.Fatal(err)
	}
}

// Market data leaves a reserve for the account and order reads. A range chart
// loading its history held the whole budget, and an account's first pass, the
// one that finds its resting orders, waited eighty seconds behind it.
func TestMarketDataLeavesAReserve(t *testing.T) {
	now := time.Unix(0, 0)
	b := NewBucket(600, 100)
	b.now = func() time.Time { return now }
	b.last = now
	ctx := context.Background()
	if err := b.Take(ctx, 60); err != nil { // 40 left
		t.Fatal(err)
	}
	short, cancel := context.WithTimeout(ctx, 20*time.Millisecond)
	defer cancel()
	if err := b.TakeLeaving(short, 10, 50); err == nil {
		t.Error("market data took weight out of the reserve")
	}
	if err := b.Take(ctx, 20); err != nil {
		t.Errorf("an account read waited with the reserve untouched: %v", err)
	}
}

// The feed's background reseed waits for a fuller budget than a chart does.
// Opening three Hyperliquid charts reseeded seven intervals each at once, and
// the range chart the person was looking at waited seventy seconds behind them.
func TestBackgroundReadsYieldToCharts(t *testing.T) {
	// The account side: its own reads never wait for a reserve, and its
	// background passes, the key check and the history archive, wait for the
	// same one market data's background does.
	if AccountReserve(context.Background()) != 0 {
		t.Error("an account read waits for a reserve")
	}
	if AccountReserve(exchange.Background(context.Background())) != reserveFor(exchange.Background(context.Background())) {
		t.Error("the account's background passes do not yield like market data's")
	}
	if reserveFor(exchange.Background(context.Background())) <= reserveFor(context.Background()) {
		t.Error("a background read leaves no more in the budget than a chart's")
	}
	if reserveFor(context.Background()) <= 0 {
		t.Error("a chart's read leaves nothing for the account")
	}
}

// fakeVenue answers /info from the captured listing and from handlers a test
// sets, and records every request body it was sent.
type fakeVenue struct {
	mu       sync.Mutex
	asked    []map[string]any
	handlers map[string]func(req map[string]any) any
}

func newFake(t *testing.T) (*Market, *fakeVenue) {
	t.Helper()
	listing, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__metaAndAssetCtxs.json"))
	if err != nil {
		t.Skipf("listing not captured: %v", err)
	}
	xyzListing, _ := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__metaAndAssetCtxs_xyz.json"))
	dexes, _ := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__perpDexs.json"))
	f := &fakeVenue{handlers: map[string]func(map[string]any) any{}}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req map[string]any
		_ = json.Unmarshal(body, &req)
		f.mu.Lock()
		f.asked = append(f.asked, req)
		h := f.handlers[fmt.Sprint(req["type"])]
		f.mu.Unlock()
		if req["type"] == "metaAndAssetCtxs" {
			if req["dex"] == XYZ && h == nil {
				_, _ = w.Write(xyzListing)
				return
			}
			if req["dex"] == nil {
				_, _ = w.Write(listing)
				return
			}
		}
		if req["type"] == "perpDexs" && h == nil {
			_, _ = w.Write(dexes)
			return
		}
		if h == nil {
			// What the real venue answers to a question it cannot answer.
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte("null"))
			return
		}
		_ = json.NewEncoder(w).Encode(h(req))
	}))
	t.Cleanup(srv.Close)
	return &Market{base: srv.URL, http: srv.Client()}, f
}

func (f *fakeVenue) count(typ string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, r := range f.asked {
		if r["type"] == typ {
			n++
		}
	}
	return n
}

func candlesFrom(from, to, step int64) []candleRow {
	var out []candleRow
	for t := from - from%step; t <= to; t += step {
		if t < from {
			continue
		}
		out = append(out, candleRow{Open: t, Close: t + step - 1, Coin: "BTC", O: "1", H: "2", L: "0.5", C: "1.5", V: "10", Trades: 3})
	}
	return out
}

// Asked for the last N bars, the venue is asked for a range that holds them
// and the answer is cut to the newest N, oldest first.
func TestKlinesTurnsACountIntoARange(t *testing.T) {
	m, f := newFake(t)
	var asked map[string]any
	f.handlers["candleSnapshot"] = func(req map[string]any) any {
		asked = req["req"].(map[string]any)
		from, to := int64(asked["startTime"].(float64)), int64(asked["endTime"].(float64))
		return candlesFrom(from-60_000*3, to, 60_000) // a venue answering a little wide
	}
	end := int64(1_790_000_000_000)
	bars, err := m.Klines(context.Background(), "BTCUSDC", domain.I1m, 10, 0, end)
	if err != nil {
		t.Fatal(err)
	}
	if asked["coin"] != "BTC" || asked["interval"] != "1m" {
		t.Errorf("asked %v", asked)
	}
	if got := int64(asked["endTime"].(float64)) - int64(asked["startTime"].(float64)) + 1; got != 10*60_000 {
		t.Errorf("asked for a range of %dms, want ten minutes", got)
	}
	if len(bars) != 10 {
		t.Fatalf("%d bars, want the newest 10", len(bars))
	}
	if bars[9].OpenMS > end || bars[0].OpenMS >= bars[9].OpenMS {
		t.Errorf("bars not the newest ten oldest first: %d .. %d", bars[0].OpenMS, bars[9].OpenMS)
	}
	// Hyperliquid sends no quote volume; the seed estimates it at the
	// typical price so a VWAP has something to divide.
	if want := 10 * (2 + 0.5 + 1.5) / 3.0; bars[0].QuoteVolume != want {
		t.Errorf("quote volume %v, want %v", bars[0].QuoteVolume, want)
	}
}

// From a start, the first N after it.
func TestKlinesFromAStartKeepsTheOldestEnd(t *testing.T) {
	m, f := newFake(t)
	f.handlers["candleSnapshot"] = func(req map[string]any) any {
		r := req["req"].(map[string]any)
		return candlesFrom(int64(r["startTime"].(float64)), int64(r["endTime"].(float64))+60_000*5, 60_000)
	}
	start := int64(1_790_000_040_000)
	bars, err := m.Klines(context.Background(), "BTCUSDC", domain.I1m, 5, start, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(bars) != 5 || bars[0].OpenMS != start {
		t.Fatalf("got %d bars from %d, want 5 from %d", len(bars), bars[0].OpenMS, start)
	}
}

// A symbol the venue does not list never reaches it: the real venue answers a
// candle request for one with a bare 500, and a subscription by dropping the
// whole socket.
func TestAnUnlistedSymbolIsRefusedBeforeItIsSent(t *testing.T) {
	m, f := newFake(t)
	f.handlers["candleSnapshot"] = func(map[string]any) any { return []candleRow{} }
	ctx := context.Background()

	if _, err := m.Klines(ctx, "NOPEUSDC", domain.I1m, 10, 0, 0); err == nil || !strings.Contains(err.Error(), "not listed") {
		t.Errorf("klines for an unlisted coin: %v", err)
	}
	if _, err := m.Streams(ctx, "NOPEUSDC"); err == nil {
		t.Error("streams for an unlisted coin were built")
	}
	// A delisted one is unlisted too.
	if _, err := m.Streams(ctx, "MATICUSDC"); err == nil {
		t.Error("streams for a delisted coin were built")
	}
	if n := f.count("candleSnapshot"); n != 0 {
		t.Errorf("%d candle requests reached the venue for coins it does not list", n)
	}

	frame, err := m.BoardSubscribe([]domain.Symbol{"BTCUSDC", "NOPEUSDC", "KPEPEUSDC"}, true, 1)
	if err != nil {
		t.Fatal(err)
	}
	lines := strings.Split(string(frame), "\n")
	if len(lines) != 2 || strings.Contains(string(frame), "NOPE") || !strings.Contains(string(frame), `"kPEPE"`) {
		t.Errorf("board frames %q: want BTC and kPEPE, by their wire names, and nothing for NOPE", frame)
	}
}

// One listing read serves every caller inside the minute.
func TestTheListingIsReadOncePerMinute(t *testing.T) {
	m, f := newFake(t)
	ctx := context.Background()
	for i := 0; i < 5; i++ {
		if _, err := m.Instruments(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := m.Tickers(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if n := f.count("metaAndAssetCtxs"); n != len(Dexes) {
		t.Errorf("the listing was read %d times, want once per exchange", n)
	}
}

// Every subscription a chart needs, by the coin's wire name, on the shared
// connection rather than a socket of its own.
func TestStreamsSubscribeToTheWholeChart(t *testing.T) {
	m, _ := newFake(t)
	specs, err := m.Streams(context.Background(), "KPEPEUSDC")
	if err != nil {
		t.Fatal(err)
	}
	if len(specs) != 1 || specs[0].URL != WSURL || specs[0].Dial == nil {
		t.Fatalf("specs %+v", specs)
	}
	var subs []string
	for _, f := range specs[0].Subscribe {
		var msg struct {
			Method       string         `json:"method"`
			Subscription map[string]any `json:"subscription"`
		}
		if err := json.Unmarshal(f, &msg); err != nil {
			t.Fatal(err)
		}
		if msg.Method != "subscribe" || msg.Subscription["coin"] != "kPEPE" {
			t.Errorf("frame %s", f)
		}
		typ := fmt.Sprint(msg.Subscription["type"])
		if msg.Subscription["fast"] == true {
			typ += "/fast"
		}
		if n, ok := msg.Subscription["nSigFigs"]; ok {
			typ += fmt.Sprintf("/%v", n)
		}
		if iv, ok := msg.Subscription["interval"]; ok {
			typ += fmt.Sprintf("/%v", iv)
		}
		subs = append(subs, typ)
	}
	want := "trades,l2Book,l2Book/fast,l2Book/4,l2Book/3,l2Book/2,bbo,activeAssetCtx," +
		"candle/1m,candle/5m,candle/15m,candle/1h,candle/4h,candle/1d"
	if got := strings.Join(subs, ","); got != want {
		t.Errorf("subscriptions %s, want %s", got, want)
	}
}

// Ten pages forward cannot reach years back, so the start is pulled in first:
// what is lost is the oldest end, never the newest.
func TestFundingHistoryGivesUpTheOldestEnd(t *testing.T) {
	m, f := newFake(t)
	hour := time.Hour.Milliseconds()
	var starts []int64
	f.handlers["fundingHistory"] = func(req map[string]any) any {
		from := int64(req["startTime"].(float64))
		to := int64(req["endTime"].(float64))
		starts = append(starts, from)
		var rows []fundingRow
		for t := (from + hour - 1) / hour * hour; t <= to && len(rows) < fundingPage; t += hour {
			rows = append(rows, fundingRow{Coin: "BTC", FundingRate: "0.0000125", Time: t})
		}
		return rows
	}
	end := int64(1_790_000_000_000) / hour * hour
	events, err := m.FundingHistory(context.Background(), "BTCUSDC", 0, end)
	if err != nil {
		t.Fatal(err)
	}
	if len(starts) != exchange.FundingPages {
		t.Errorf("%d pages asked, want %d", len(starts), exchange.FundingPages)
	}
	if len(events) == 0 || events[len(events)-1].AtMS != end {
		t.Fatalf("the newest settlement is missing: last of %d is %v", len(events), events[len(events)-1])
	}
	for i := 1; i < len(events); i++ {
		if events[i].AtMS-events[i-1].AtMS != hour {
			t.Fatalf("a gap or a repeat between %d and %d", events[i-1].AtMS, events[i].AtMS)
		}
	}
}
