package exchange

import (
	"container/list"
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
)

// Klines asks the venue for candles, or hands back an answer already fetched.
//
// The venues count requests per IP, and this process is one IP for everybody on
// the box. Two people opening BTCUSDT 5m a second apart is two identical
// requests against a budget they share; a hundred people is a ban, and a ban is
// every chart on the box failing to load history at once. That is not
// hypothetical, it happened here on 2026-09-03, from one machine's own
// testing.
//
// Two mechanisms, and the second matters more than the first under load:
//
//   - Answers are held for a moment after they arrive, so the second asker gets
//     the first one's answer.
//   - Askers arriving while a fetch is in flight wait for it rather than
//     starting their own. Ten panes opening together are one request.
//
// What is held is only what cannot have changed. A page ending in the past is
// closed candles, which the venue will keep answering identically, and it
// stands for minutes. A page running to now ends in the bar currently forming
// and stands for seconds, long enough to collapse a crowd of openers, short
// enough that nobody is reading a stale candle. The forming bar arrives on the
// socket regardless, so those seconds are invisible on a drawn chart.
//
// A function taking the market rather than a wrapper around it, deliberately. A
// Market is asked at runtime whether it also serves funding or its own tape,
// both are optional interfaces that only some adapters satisfy, and a
// decorator answers no to every such question unless it forwards each one by
// hand, where one missed forward silently turns a feature off. So the caching
// sits beside the interface instead of in front of it.
//
// The cache is process-wide because the thing it protects is: the venue counts
// against an address, not against a feed or a request.
func Klines(ctx context.Context, m Market, sym domain.Symbol, iv domain.Interval,
	limit int, startMS, endMS int64) ([]candles.Bar, error) {
	return shared.klines(ctx, m, sym, iv, limit, startMS, endMS)
}

var shared = &klineCache{
	live: cacheLive, closed: cacheClosed, max: cacheMax,
	entries: map[string]*list.Element{},
	order:   list.New(),
	pending: map[string]*inflight{},
}

type klineCache struct {
	// How long an answer stands. Both are deliberately short: this exists to
	// collapse simultaneous askers, not to become a store of market history.
	live   time.Duration
	closed time.Duration
	max    int

	mu      sync.Mutex
	entries map[string]*list.Element
	order   *list.List // front is newest
	pending map[string]*inflight
}

type cacheEntry struct {
	key  string
	bars []candles.Bar
	till time.Time
}

// inflight is one fetch several callers are waiting on.
type inflight struct {
	done chan struct{}
	bars []candles.Bar
	err  error
}

const (
	cacheLive   = 3 * time.Second
	cacheClosed = 10 * time.Minute
	cacheMax    = 256
)

func (c *klineCache) klines(ctx context.Context, m Market, sym domain.Symbol, iv domain.Interval,
	limit int, startMS, endMS int64) ([]candles.Bar, error) {

	key := fmt.Sprintf("%s|%s|%s|%d|%d|%d", m.Venue(), sym, iv, limit, startMS, endMS)

	if bars, ok := c.hit(key); ok {
		return bars, nil
	}

	// One fetch per key. Whoever gets here first does the work and everybody
	// else waits on it, which is the difference between ten panes opening
	// together costing one request and costing ten.
	c.mu.Lock()
	if f, running := c.pending[key]; running {
		c.mu.Unlock()
		select {
		case <-f.done:
			// The one doing the work gave up, not the venue. A range pane
			// moved on mid-fetch cancels its own requests, and this caller is
			// a different pane that still wants the answer, so it asks again
			// rather than inheriting somebody else's cancel.
			if isCancel(f.err) && ctx.Err() == nil {
				return c.klines(ctx, m, sym, iv, limit, startMS, endMS)
			}
			return f.bars, f.err
		case <-ctx.Done():
			return nil, ctx.Err()
		}
	}
	f := &inflight{done: make(chan struct{})}
	c.pending[key] = f
	c.mu.Unlock()

	f.bars, f.err = m.Klines(ctx, sym, iv, limit, startMS, endMS)
	close(f.done)

	c.mu.Lock()
	delete(c.pending, key)
	c.mu.Unlock()

	if f.err == nil {
		c.put(key, f.bars, c.ttl(iv, endMS))
	}
	return f.bars, f.err
}

// ttl is how long this answer can stand: minutes for a page of closed candles,
// seconds for one that runs up to the bar currently forming.
func (c *klineCache) ttl(iv domain.Interval, endMS int64) time.Duration {
	if endMS > 0 && endMS < time.Now().UnixMilli()-iv.StepMS() {
		return c.closed
	}
	return c.live
}

func (c *klineCache) hit(key string) ([]candles.Bar, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.entries[key]
	if !ok {
		return nil, false
	}
	e := el.Value.(*cacheEntry)
	if time.Now().After(e.till) {
		c.order.Remove(el)
		delete(c.entries, key)
		return nil, false
	}
	c.order.MoveToFront(el)
	return e.bars, true
}

func (c *klineCache) put(key string, bars []candles.Bar, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.entries[key]; ok {
		e := el.Value.(*cacheEntry)
		e.bars, e.till = bars, time.Now().Add(ttl)
		c.order.MoveToFront(el)
		return
	}
	c.entries[key] = c.order.PushFront(&cacheEntry{key: key, bars: bars, till: time.Now().Add(ttl)})
	for c.order.Len() > c.max {
		oldest := c.order.Back()
		c.order.Remove(oldest)
		delete(c.entries, oldest.Value.(*cacheEntry).key)
	}
}

func isCancel(err error) bool {
	return errors.Is(err, context.Canceled) || errors.Is(err, context.DeadlineExceeded)
}
