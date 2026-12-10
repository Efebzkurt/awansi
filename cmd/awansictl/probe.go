package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/efebzkurt/awansi/internal/domain"
)

// A probe answers one question per stream: does subscribing to it actually
// deliver data?
//
// Whether a channel delivers decides whether candles can be taken from the
// exchange or must be folded locally from trades, which is a foundational
// choice, so it is measured rather than assumed.
//
// Each case gets its own connection, so a silent channel cannot hide behind a
// busy one on the same socket.
// samplesPerStream is how many whole frames to retain per stream for goldens.
const samplesPerStream = 3

type probeCase struct {
	Venue  domain.Venue
	Stream string // human label
	URL    string
	Sub    string // JSON sent after open; empty when the URL carries the subscription

	// Trades marks a stream whose frames carry prints, so the rows inside each
	// frame are counted as well as the frames themselves.
	//
	// The distinction is the whole point for tick charts. Hyperliquid batches
	// several prints into a `data` array. A
	// decoder that reads one row per frame is counting frames and calling them
	// trades, which is wrong by whatever the batching factor happens to be,
	// and that factor rises with how busy the market is, so it is worst exactly
	// when it matters.
	Trades bool
}

type probeResult struct {
	probeCase
	Messages int
	// Prints is the number of trade rows across every frame, for cases marked
	// Trades. Equal to Messages on a venue that sends one print per frame.
	Prints  int
	Acks    int
	First   string
	Reject  string // the venue explicitly refused the subscription
	Samples [][]byte
	Err     error
}

func probeCases(sym string) []probeCase {
	// Hyperliquid names a perpetual by its coin alone, "BTC", and settles
	// everything in USDC, so the probe's symbol loses whichever quote it was
	// given. Lower case k coins (kPEPE) need the adapter's table, which a probe
	// of BTC does not.
	hlCoin := strings.TrimSuffix(strings.TrimSuffix(strings.ToUpper(sym), "USDT"), "USDC")
	hlSub := func(sub string) string {
		return `{"method":"subscribe","subscription":` + sub + `}`
	}
	hlURL := "wss://api.hyperliquid.xyz/ws"

	return []probeCase{
		// Hyperliquid. One endpoint for everything, and every subscription is
		// acknowledged with a subscriptionResponse frame, so silence here is
		// silence and not a typo.
		{domain.Hyperliquid, "trades", hlURL, hlSub(fmt.Sprintf(`{"type":"trades","coin":%q}`, hlCoin)), true},
		{domain.Hyperliquid, "l2Book", hlURL, hlSub(fmt.Sprintf(`{"type":"l2Book","coin":%q}`, hlCoin)), false},
		{domain.Hyperliquid, "l2Book (fast)", hlURL, hlSub(fmt.Sprintf(`{"type":"l2Book","coin":%q,"fast":true}`, hlCoin)), false},
		{domain.Hyperliquid, "bbo", hlURL, hlSub(fmt.Sprintf(`{"type":"bbo","coin":%q}`, hlCoin)), false},
		{domain.Hyperliquid, "candle1m", hlURL, hlSub(fmt.Sprintf(`{"type":"candle","coin":%q,"interval":"1m"}`, hlCoin)), false},
		{domain.Hyperliquid, "activeAssetCtx", hlURL, hlSub(fmt.Sprintf(`{"type":"activeAssetCtx","coin":%q}`, hlCoin)), false},
		{domain.Hyperliquid, "allMids", hlURL, hlSub(`{"type":"allMids"}`), false},
		// A coin that does not exist, to see what a refusal looks like.
		{domain.Hyperliquid, "trades (bad coin)", hlURL, hlSub(`{"type":"trades","coin":"NOPECOIN"}`), true},
	}
}

// countPrints is how many trade rows one frame carries.
//
// Hyperliquid puts its prints in a `data` array, so the array is counted by
// length and anything else counts as the single print it is. A frame that will not
// parse counts as zero rather than one, guessing upward here would overstate
// exactly the number this probe exists to measure.
func countPrints(raw []byte) int {
	var m struct {
		Data json.RawMessage `json:"data"`
	}
	if json.Unmarshal(raw, &m) != nil {
		return 0
	}
	if len(m.Data) == 0 {
		return 1 // no envelope: the frame is the print
	}
	var rows []json.RawMessage
	if json.Unmarshal(m.Data, &rows) != nil {
		return 1 // a `data` object rather than an array
	}
	return len(rows)
}

// classify sorts a frame into acknowledgement, explicit rejection, or data.
//
// The three are worth keeping apart. An ack followed by silence is the finding
// this whole command exists to detect: the venue accepted the subscription and
// then sent nothing. A rejection followed by silence is merely a wrong channel
// name or a wrong endpoint, which is a bug in the probe and not a fact about
// the venue. Collapsing them makes the second look like the first.
func classify(raw []byte) (ack bool, reject string) {
	var m map[string]any
	if json.Unmarshal(raw, &m) != nil {
		return false, ""
	}
	if ch, ok := m["channel"].(string); ok {
		switch ch {
		case "subscriptionResponse":
			return true, "" // Hyperliquid
		case "error":
			msg, _ := m["data"].(string)
			return false, msg // Hyperliquid
		}
	}
	return false, ""
}

func runProbe(ctx context.Context, c probeCase, window time.Duration) probeResult {
	res := probeResult{probeCase: c}

	dialCtx, cancelDial := context.WithTimeout(ctx, 15*time.Second)
	defer cancelDial()

	conn, _, err := websocket.Dial(dialCtx, c.URL, nil)
	if err != nil {
		res.Err = fmt.Errorf("dial: %w", err)
		return res
	}
	defer conn.CloseNow()
	conn.SetReadLimit(8 << 20)

	if c.Sub != "" {
		if err := conn.Write(ctx, websocket.MessageText, []byte(c.Sub)); err != nil {
			res.Err = fmt.Errorf("subscribe: %w", err)
			return res
		}
	}

	readCtx, cancelRead := context.WithTimeout(ctx, window)
	defer cancelRead()

	for {
		_, raw, err := conn.Read(readCtx)
		if err != nil {
			// The window expiring is the normal exit, not a failure.
			if readCtx.Err() != nil {
				return res
			}
			res.Err = err
			return res
		}
		if ack, reject := classify(raw); ack || reject != "" {
			if reject != "" && res.Reject == "" {
				res.Reject = reject
			}
			res.Acks++
			continue
		}
		res.Messages++
		if c.Trades {
			res.Prints += countPrints(raw)
		}
		if res.First == "" {
			res.First = truncate(string(raw), 88)
		}
		// Keep a few whole frames so decoder tests can run against bytes the
		// venue actually sent. A golden written from memory of the API docs
		// tests the memory, not the venue.
		if len(res.Samples) < samplesPerStream {
			res.Samples = append(res.Samples, append([]byte(nil), raw...))
		}
	}
}

func truncate(s string, n int) string {
	s = strings.ReplaceAll(s, "\n", " ")
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}

// ProbeStreams runs every case for the given venues concurrently and prints a
// matrix. Concurrency is per case and they are independent connections, so the
// whole run takes one window rather than one window per stream.
func ProbeStreams(ctx context.Context, venues []domain.Venue, sym string, window time.Duration) []probeResult {
	want := map[domain.Venue]bool{}
	for _, v := range venues {
		want[v] = true
	}

	var cases []probeCase
	for _, c := range probeCases(sym) {
		if want[c.Venue] {
			cases = append(cases, c)
		}
	}

	results := make([]probeResult, len(cases))
	var wg sync.WaitGroup
	for i, c := range cases {
		wg.Add(1)
		go func() {
			defer wg.Done()
			results[i] = runProbe(ctx, c, window)
		}()
	}
	wg.Wait()

	sort.SliceStable(results, func(i, j int) bool {
		if results[i].Venue != results[j].Venue {
			return results[i].Venue < results[j].Venue
		}
		return results[i].Messages > results[j].Messages
	})
	return results
}

// WriteCaptures saves the retained frames as one JSON-lines file per stream,
// named venue__stream.jsonl, for use as decoder test fixtures.
func WriteCaptures(dir string, results []probeResult) error {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	for _, r := range results {
		if len(r.Samples) == 0 {
			continue
		}
		safe := strings.NewReplacer("/", "_", " ", "", "(", "", ")", "", "@", "_", ".", "_").
			Replace(r.Stream)
		name := filepath.Join(dir, fmt.Sprintf("%s__%s.jsonl", r.Venue, safe))

		var buf bytes.Buffer
		for _, s := range r.Samples {
			buf.Write(bytes.ReplaceAll(s, []byte("\n"), []byte(" ")))
			buf.WriteByte('\n')
		}
		if err := os.WriteFile(name, buf.Bytes(), 0o644); err != nil {
			return err
		}
	}
	return nil
}
