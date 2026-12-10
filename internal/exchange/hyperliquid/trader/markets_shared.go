package trader

import (
	"context"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// sharedMarketsTTL is how long one read of the listing serves every trader.
const sharedMarketsTTL = 10 * time.Minute

// partialMarketsTTL is how long a listing missing a builder exchange serves.
// Held for the full ten minutes, it refused every order on that exchange as
// unlisted for ten minutes.
const partialMarketsTTL = 5 * time.Second

// sharedMarkets is the venue's listing, read once per host and shared by every
// trader in the process.
//
// Each trader used to read it for itself, two or three requests at twenty
// weight each, and a trader is built for every account the daemon opens: a
// tab, an order request, the background sweep. On one server IP that was the
// same public list bought again for every account. Keyed by the API host, so
// the testnet's listing, whose asset numbers name other coins, never answers
// for the mainnet's. The map is never changed once built, so sharing it is
// safe.
var sharedMarkets = &marketCache{entries: map[string]*marketEntry{}}

type marketCache struct {
	mu      sync.Mutex
	entries map[string]*marketEntry
}

type marketEntry struct {
	mu      sync.Mutex // one read per host at a time; the rest wait for it
	markets map[domain.Symbol]market
	at      time.Time
	ttl     time.Duration
}

// read says, beside the listing, whether part of it could not be read.
func (c *marketCache) get(ctx context.Context, host string,
	read func(context.Context) (map[domain.Symbol]market, bool, error)) (map[domain.Symbol]market, error) {

	c.mu.Lock()
	e := c.entries[host]
	if e == nil {
		e = &marketEntry{}
		c.entries[host] = e
	}
	c.mu.Unlock()

	e.mu.Lock()
	defer e.mu.Unlock()
	if e.markets != nil && time.Since(e.at) < e.ttl {
		return e.markets, nil
	}
	// Read for every trader waiting on this entry, so not stopped by the one
	// that happened to ask: an order request the browser gave up on cancelled
	// the builder exchange's listing for all of them. Its deadline still holds.
	rctx := context.WithoutCancel(ctx)
	if d, ok := ctx.Deadline(); ok {
		var cancel context.CancelFunc
		rctx, cancel = context.WithDeadline(rctx, d)
		defer cancel()
	}
	m, partial, err := read(rctx)
	if err != nil {
		// A stale listing beats none: the symbols and asset numbers of what
		// is already listed do not change.
		if e.markets != nil {
			return e.markets, nil
		}
		return nil, err
	}
	e.markets, e.at, e.ttl = m, time.Now(), sharedMarketsTTL
	if partial {
		e.ttl = partialMarketsTTL
	}
	return m, nil
}
