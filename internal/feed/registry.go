package feed

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/pool"
)

// idleGrace is how long a feed with no subscribers stays alive.
//
// Without it, clicking through a symbol list tears down and rebuilds a
// websocket per keystroke, and each rebuild costs a REST depth snapshot and a
// fresh set of aggregators that start empty. With it, going back to a symbol
// you just left is instant and costs nothing.
const idleGrace = 45 * time.Second

// Key names one feed: a market on an exchange.
//
// The venue is half the key rather than a field on the registry, because the
// same symbol on two exchanges is two different markets with two different
// books and two different prices. Keyed by symbol alone, as this was before
// three venues existed, switching exchange would hand back the other one's
// feed under the new name.
type Key struct {
	Venue  domain.Venue
	Symbol domain.Symbol
}

func (k Key) String() string { return string(k.Venue) + "|" + string(k.Symbol) }

// Registry hands out one Feed per market, creating them on demand.
//
// Market data is public, so feeds are shared across every tab and every user.
// Only account state is per-user, and none of that lives here, it is in
// internal/account, keyed by user id.
type Registry struct {
	markets map[domain.Venue]exchange.Market
	log     *slog.Logger

	// ctx is the process lifetime. Each feed gets a child of it, so shutting
	// the daemon down closes every venue socket without tracking them here.
	ctx context.Context

	// The refcount, the grace and the eviction, which this shares with
	// account.Hub. See internal/pool: the two were written separately and
	// arrived at the same shape, and it is one shape now.
	feeds *pool.Pool[Key, *Feed]

	// The seams the pool is built with, kept as fields so a test can replace
	// them. The real build dials an exchange and the real grace is three
	// quarters of a minute.
	build func(Key) (*Feed, error)
	serve func(context.Context, Key, *Feed)
	grace time.Duration
}

func NewRegistry(ctx context.Context, markets map[domain.Venue]exchange.Market, log *slog.Logger) *Registry {
	if log == nil {
		log = slog.Default()
	}
	r := &Registry{ctx: ctx, markets: markets, log: log}
	r.build = r.open
	r.grace = idleGrace
	r.serve = func(ctx context.Context, k Key, f *Feed) {
		if err := f.Run(ctx); err != nil && ctx.Err() == nil {
			r.log.Error("feed stopped", "venue", k.Venue, "symbol", k.Symbol, "err", err)
		}
	}
	r.start()
	return r
}

// start builds the pool from the seams above. Called again by a test that has
// replaced one of them.
func (r *Registry) start() {
	r.feeds = pool.New(r.ctx, pool.Config[Key, *Feed]{
		Grace: r.grace,
		Build: func(k Key) (*Feed, error) { return r.build(k) },
		Serve: func(ctx context.Context, k Key, f *Feed) { r.serve(ctx, k, f) },
		// Nothing to undo: a Feed that lost the race was allocated and never
		// run, so there is no socket behind it.
		Opened:  func(k Key) { r.log.Info("feed started", "venue", k.Venue, "symbol", k.Symbol) },
		Evicted: func(k Key) { r.log.Info("feed stopped, idle", "venue", k.Venue, "symbol", k.Symbol) },
	})
}

// open is the real build: one feed for one market on one exchange.
func (r *Registry) open(k Key) (*Feed, error) {
	market, ok := r.markets[k.Venue]
	if !ok {
		return nil, fmt.Errorf("unknown exchange %q", k.Venue)
	}
	return New(Config{Market: market, Symbol: k.Symbol, Log: r.log}), nil
}

// Market returns one venue's adapter.
func (r *Registry) Market(v domain.Venue) (exchange.Market, error) {
	m, ok := r.markets[v]
	if !ok {
		return nil, fmt.Errorf("unknown exchange %q", v)
	}
	return m, nil
}

// Acquire returns the feed for a market, starting it if nothing holds it yet.
// The returned release function must be called exactly once.
func (r *Registry) Acquire(k Key) (*Feed, func(), error) {
	k.Symbol = domain.Symbol(strings.ToUpper(string(k.Symbol)))
	// Asked here rather than left to the build, because it is a question about
	// how this daemon is configured rather than about opening anything, and
	// because a build seam a test has replaced would answer it wrongly.
	if _, ok := r.markets[k.Venue]; !ok {
		return nil, nil, fmt.Errorf("unknown exchange %q", k.Venue)
	}
	return r.feeds.Acquire(k)
}

// Running is the feed for a market if one is open now, without opening one
// or holding it. For a read that only means something while a tab is
// watching the market anyway.
func (r *Registry) Running(k Key) (*Feed, bool) {
	k.Symbol = domain.Symbol(strings.ToUpper(string(k.Symbol)))
	return r.feeds.Current(k)
}

// Live lists the markets currently fed, for diagnostics.
func (r *Registry) Live() []Key { return r.feeds.Keys() }
