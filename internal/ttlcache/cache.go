// Package ttlcache holds one value per key, fetched on a miss and refetched
// when it goes stale, locking per key rather than per cache.
//
// The three things this server holds rather than asks for every time.
//
// A symbol list, a venue's 24-hour summary, and CoinGecko's market-cap ranking.
// They were thirteen of the Server struct's twenty-two fields, three mutexes,
// three maps, a timestamp and a busy flag, and three copies of the same
// fetch-or-serve-what-we-have logic, each written slightly differently.
//
// The copies were not identical in the way that mattered. Two of them held
// their mutex across the network call:
//
//	s.instMu.Lock()
//	defer s.instMu.Unlock()
//	...
//	list, err := market.Instruments(ctx)   // still holding it
//
// exchangeInfo is a heavy call on every exchange, so every venue's symbol
// lookup queued behind whichever venue was slowest, for as long as the request
// timeout allowed. tickers() had the same shape. Only the background refresh
// behind the watchlist got it right, and it got it right by being written a
// third time rather than by sharing anything.
//
// Cache locks per key instead. One venue's slow fetch no longer holds up
// another's, and two callers asking for the same venue at the same time still
// queue, which is the part worth keeping, because it is what stops a cold
// start firing three identical requests at one exchange.

package ttlcache

import (
	"sync"
	"time"
)

// Cache is one value per key, refetched when it goes stale.
//
// The two predicates exist because the three caches disagree about what is
// worth remembering, and they disagreed before this file did. Each is nil
// where its cache had no such rule.
type Cache[K comparable, V any] struct {
	ttl time.Duration

	// CacheOK gates what Get remembers. Only the coin ranking sets it: its
	// freshness test was `s.coin != nil`, so a nil list there had always
	// behaved as though nothing were held.
	CacheOK func(V) bool

	// RefreshOK gates what Refresh remembers. Only the tickers set it: the
	// background pass stored a list only when it had rows in it, and left the
	// entry stale otherwise so the next tick would try again.
	RefreshOK func(V) bool

	// OnStore is anything that has to be derived the moment a value lands. The
	// tickers use it for the 24-hour opens, which are read twenty at a time,
	// four times a second, off a list of five hundred.
	OnStore func(K, V)

	mu      sync.Mutex
	entries map[K]*cacheEntry[V]
}

type cacheEntry[V any] struct {
	// fetch serialises the callers of one key. Held across the network call,
	// deliberately, and only for this key.
	fetch sync.Mutex

	// mu guards everything below, and is never held across anything slow.
	mu   sync.Mutex
	val  V
	at   time.Time
	have bool
	busy bool
}

func New[K comparable, V any](ttl time.Duration) *Cache[K, V] {
	return &Cache[K, V]{ttl: ttl, entries: make(map[K]*cacheEntry[V], 3)}
}

// entryFor is the per-key state, created on first sight.
func (c *Cache[K, V]) entryFor(k K) *cacheEntry[V] {
	c.mu.Lock()
	defer c.mu.Unlock()
	e, ok := c.entries[k]
	if !ok {
		e = &cacheEntry[V]{}
		c.entries[k] = e
	}
	return e
}

// read is what is held for a key, and whether it is still fresh.
func (e *cacheEntry[V]) read(ttl time.Duration) (val V, have, fresh bool) {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.val, e.have, e.have && time.Since(e.at) < ttl
}

func (e *cacheEntry[V]) store(v V) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.val, e.at, e.have = v, time.Now(), true
}

// backdate pushes the clock back on what is held, so a venue that just failed
// is retried on the TTL rather than on every tick of whatever is asking.
func (e *cacheEntry[V]) backdate(d time.Duration) {
	e.mu.Lock()
	defer e.mu.Unlock()
	e.at = time.Now().Add(-d)
}

func (c *Cache[K, V]) keep(k K, v V, ok func(V) bool) {
	if ok != nil && !ok(v) {
		return
	}
	c.entryFor(k).store(v)
	if c.OnStore != nil {
		c.OnStore(k, v)
	}
}

// Get returns the held value if it is fresh, and otherwise fetches.
//
// A fetch that fails is answered with whatever is held, however old. An
// hours-old symbol list is almost entirely right and a watchlist five seconds
// behind is still a watchlist; neither is worth replacing with an error banner.
// Only a failure with nothing held at all is an error.
func (c *Cache[K, V]) Get(k K, fetch func() (V, error)) (V, error) {
	e := c.entryFor(k)

	e.fetch.Lock()
	defer e.fetch.Unlock()

	if val, _, fresh := e.read(c.ttl); fresh {
		return val, nil
	}

	v, err := fetch()
	if err != nil {
		if held, have, _ := e.read(c.ttl); have {
			return held, nil
		}
		var zero V
		return zero, err
	}
	c.keep(k, v, c.CacheOK)
	return v, nil
}

// Peek is what is held, and whether it is still fresh, without waiting.
//
// For callers that must not block: the live watchlist is rebuilt four times a
// second on the session's own loop, and that loop also writes to the socket, so
// a REST call on it would stall every chart in the tab for a round trip.
func (c *Cache[K, V]) Peek(k K) (val V, fresh bool) {
	v, _, f := c.entryFor(k).read(c.ttl)
	return v, f
}

// Refresh replaces a key out of band, unless one is already running.
//
// Nothing is reported: the previous value stays and the next caller tries
// again. There is nothing a browser could usefully do about a ticker fetch that
// missed once.
func (c *Cache[K, V]) Refresh(k K, fetch func() (V, error)) {
	e := c.entryFor(k)

	e.mu.Lock()
	if e.busy {
		e.mu.Unlock()
		return
	}
	e.busy = true
	e.mu.Unlock()

	go func() {
		v, err := fetch()

		e.mu.Lock()
		e.busy = false
		e.mu.Unlock()

		if err != nil {
			e.backdate(c.ttl / 2)
			return
		}
		c.keep(k, v, c.RefreshOK)
	}()
}
