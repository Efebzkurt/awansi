package hyperliquid

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/httpx"
)

// Every read Hyperliquid serves is one POST to /info with a type in the body.
// There is no GET, no path per resource, and no query string, so this package
// builds the request itself and lets httpx.DoJSON keep the body cap and the
// error shape.

// Weights of the info requests, from the venue's rate limit page. The budget is
// per IP and this process is one IP for everybody on the box.
const (
	// weightLight is l2Book, allMids, clearinghouseState, orderStatus,
	// spotClearinghouseState and exchangeStatus.
	weightLight = 2
	// weightInfo is every other documented info request.
	weightInfo = 20
	// weightRole is userRole, which is priced apart from the rest.
	weightRole = 60
)

// budgetPerMin is what this process lets itself spend of the 1200 a minute
// Hyperliquid allows an IP.
//
// Under the ceiling on purpose. The venue's answer to an IP that goes over is a
// 429 for everybody on the box, charts and orders alike, and the account reads
// in internal/exchange/hyperliquid/trader draw on the same allowance through
// Budget.
const budgetPerMin = 1000

// Budget is the request weight every Hyperliquid read in this process spends.
//
// Exported because the trading half of this venue lives in another package and
// counts against the same address. Two buckets would each believe they had the
// whole allowance.
var Budget = NewBucket(budgetPerMin, 300)

// accountReserve is the weight market data leaves in Budget for the account and
// order reads. A range chart loading its history held the whole budget, and an
// account's first pass, the one that finds its resting orders, waited eighty
// seconds behind it. A pass is a few dozen weight, so this covers several.
const accountReserve = 100

// backgroundReserve is what a background read leaves, see exchange.Background:
// enough for a chart's history as well as the account's, so the reads nobody
// is waiting on only spend what is spare. Under the burst, or they never would.
const backgroundReserve = 200

// AccountReserve is the reserve an account read leaves: none, because the
// account and its orders are what everything else makes room for, except for
// the account's own background passes, the key check and the history archive,
// which wait for what market data's background does. Opening the terminal ran
// both, 220 weight, in the seconds the charts were loading.
func AccountReserve(ctx context.Context) float64 {
	if exchange.IsBackground(ctx) {
		return backgroundReserve
	}
	return 0
}

// reserveFor is the reserve a market data read leaves, by who is waiting on it.
func reserveFor(ctx context.Context) float64 {
	if exchange.IsBackground(ctx) {
		return backgroundReserve
	}
	return accountReserve
}

// Bucket is a token bucket that refills by the minute.
type Bucket struct {
	mu     sync.Mutex
	tokens float64
	perMin float64
	burst  float64
	last   time.Time
	now    func() time.Time

	// What was spent and how often a caller had to wait, since Usage was last
	// asked. The figures the per-minute log line reports.
	spent float64
	waits int
}

// NewBucket is a bucket holding burst, refilling perMin a minute.
func NewBucket(perMin, burst float64) *Bucket {
	b := &Bucket{tokens: burst, perMin: perMin, burst: burst, now: time.Now}
	b.last = b.now()
	return b
}

func (b *Bucket) refill() {
	now := b.now()
	b.tokens += now.Sub(b.last).Minutes() * b.perMin
	if b.tokens > b.burst {
		b.tokens = b.burst
	}
	b.last = now
}

// Take waits until weight is available and spends it.
func (b *Bucket) Take(ctx context.Context, weight float64) error {
	return b.TakeLeaving(ctx, weight, 0)
}

// TakeLeaving is Take that waits until reserve would still be left after it.
// For reads that can wait, the market data, so the account and order reads,
// which cannot, always find weight. See accountReserve.
func (b *Bucket) TakeLeaving(ctx context.Context, weight, reserve float64) error {
	for {
		b.mu.Lock()
		b.refill()
		if b.tokens-weight >= reserve {
			b.tokens -= weight
			b.spent += weight
			b.mu.Unlock()
			return nil
		}
		wait := time.Duration((weight + reserve - b.tokens) / b.perMin * float64(time.Minute))
		b.waits++
		b.mu.Unlock()
		if wait < 50*time.Millisecond {
			wait = 50 * time.Millisecond
		}
		t := time.NewTimer(wait)
		select {
		case <-ctx.Done():
			t.Stop()
			return ctx.Err()
		case <-t.C:
		}
	}
}

// Spend charges weight that was only known once the answer arrived, and does
// not wait. Hyperliquid prices a candle snapshot or a paged history by how many
// rows came back, so the charge lands after the fact and the next caller waits
// for it instead.
func (b *Bucket) Spend(weight float64) {
	b.mu.Lock()
	b.refill()
	b.tokens -= weight
	b.spent += weight
	b.mu.Unlock()
}

// Usage is what was spent and how many times a caller waited since the last
// call, and what is left now. Each call starts the count again.
func (b *Bucket) Usage() (spent float64, waits int, left float64) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.refill()
	spent, waits, left = b.spent, b.waits, b.tokens
	b.spent, b.waits = 0, 0
	return spent, waits, left
}

// post asks /info one question and decodes the answer into out.
func (m *Market) post(ctx context.Context, weight float64, body any, out any) error {
	if err := Budget.TakeLeaving(ctx, weight, reserveFor(ctx)); err != nil {
		return err
	}
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.base+"/info", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	return httpx.DoJSON(m.http, req, out, "hyperliquid")
}
