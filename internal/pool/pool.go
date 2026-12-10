// One live thing per key, shared by everyone who asks for it.
//
// Two places in this daemon hand out a connection that costs something to open
// and something to keep open: feed.Registry, one public market feed per market,
// and account.Hub, one private stream per user per venue. They were written
// separately and arrived at the same shape, and account/hub.go says the
// symmetry is deliberate. This is that shape, once.
//
// What it governs is live exchange websockets, so both ways of being wrong are
// worth naming. Close one too early and it goes out from under somebody who is
// still watching, a chart that stops updating, with no error anywhere. Close
// one too late, or never, and the box holds connections for markets nobody is
// looking at and spends a venue's connection limit on them.
//
// The three rules that come out of that:
//
//   - A key is opened once. A second holder of the same key gets the same
//     value, because a second socket for one market is a second set of frames
//     and a second connection for nothing.
//   - A value outlives its last holder for a grace period. Without it, clicking
//     through a symbol list tears down and rebuilds a socket per keystroke.
//   - Releasing twice must not count as releasing two holders. Each release
//     function is a sync.Once for exactly that.
package pool

import (
	"context"
	"sync"
	"time"
)

// Config is what a pool needs to know about the thing it is holding.
type Config[K comparable, V any] struct {
	// Build opens one value.
	//
	// Called without the pool's lock held, because opening one of these
	// decrypts a credential and then talks to an exchange, and holding a mutex
	// across a network call would stall every other user's tab. The cost is
	// that two callers arriving together on a cold key both build; the loser's
	// value goes to Discard.
	Build func(K) (V, error)

	// Serve runs for as long as the value is held, on its own goroutine.
	//
	// Its context is cancelled when the value is evicted, and that cancellation
	// is what actually closes the socket. A Serve that ignores it is a
	// connection this pool believes it has closed.
	Serve func(context.Context, K, V)

	// Discard undoes a Build that lost the race described above. Nil when
	// building costs nothing to throw away.
	Discard func(V)

	// Grace is how long a value stays open after its last holder leaves. Zero
	// closes it as soon as nobody holds it.
	Grace time.Duration

	// Opened, Evicted and Dropped are where each caller puts its own log line.
	// The pool has no opinion about what any of this is called.
	Opened  func(K)
	Evicted func(K)
	Dropped func(K)
}

type entry[V any] struct {
	value  V
	cancel context.CancelFunc
	refs   int
	idle   *time.Timer
}

// Pool hands out one V per K.
type Pool[K comparable, V any] struct {
	cfg Config[K, V]

	// ctx is the process lifetime. Each value gets a child of it, so shutting
	// the daemon down closes everything without tracking it here.
	ctx context.Context

	mu   sync.Mutex
	held map[K]*entry[V]
}

func New[K comparable, V any](ctx context.Context, cfg Config[K, V]) *Pool[K, V] {
	return &Pool[K, V]{ctx: ctx, cfg: cfg, held: make(map[K]*entry[V])}
}

// Acquire returns the value for a key, opening it if nothing holds it yet.
//
// The release function must be called exactly once, and calling it more than
// once is harmless.
func (p *Pool[K, V]) Acquire(k K) (V, func(), error) {
	p.mu.Lock()
	if e, ok := p.held[k]; ok {
		p.hold(e)
		p.mu.Unlock()
		return e.value, p.releaser(k, e), nil
	}
	p.mu.Unlock()

	value, err := p.cfg.Build(k)
	if err != nil {
		var zero V
		return zero, nil, err
	}

	p.mu.Lock()
	// Re-check: another caller may have arrived here while we were connecting.
	if existing, ok := p.held[k]; ok {
		p.hold(existing)
		p.mu.Unlock()
		if p.cfg.Discard != nil {
			p.cfg.Discard(value)
		}
		return existing.value, p.releaser(k, existing), nil
	}

	ctx, cancel := context.WithCancel(p.ctx)
	e := &entry[V]{value: value, cancel: cancel, refs: 1}
	p.held[k] = e
	p.mu.Unlock()

	if p.cfg.Serve != nil {
		go p.cfg.Serve(ctx, k, value)
	}
	if p.cfg.Opened != nil {
		p.cfg.Opened(k)
	}
	return value, p.releaser(k, e), nil
}

// hold takes one reference, and calls off any shutdown in flight. The caller
// holds the lock.
//
// Stopping the timer is belt to the re-check's braces: the eviction below asks
// again under the lock, so a timer that fires anyway declines. Both are here on
// purpose, the re-check is what makes it correct, and this is what stops the
// work being scheduled at all.
func (p *Pool[K, V]) hold(e *entry[V]) {
	if e.idle != nil {
		e.idle.Stop()
		e.idle = nil
	}
	e.refs++
}

// releaser is one holder's way of letting go of the entry it was handed.
//
// Bound to the entry and not only the key: after a Drop the key may hold a
// successor, and a late release from the dropped value's holder would
// otherwise take the successor's holder away from it.
func (p *Pool[K, V]) releaser(k K, mine *entry[V]) func() {
	var once sync.Once
	return func() { once.Do(func() { p.release(k, mine) }) }
}

func (p *Pool[K, V]) release(k K, mine *entry[V]) {
	p.mu.Lock()
	defer p.mu.Unlock()

	e, ok := p.held[k]
	if !ok || e != mine {
		return
	}
	e.refs--
	if e.refs > 0 {
		return
	}

	e.idle = time.AfterFunc(p.cfg.Grace, func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		// Re-check under the lock: a holder may have arrived between the timer
		// firing and this running.
		cur, ok := p.held[k]
		if !ok || cur.refs > 0 {
			return
		}
		cur.cancel()
		delete(p.held, k)
		if p.cfg.Evicted != nil {
			p.cfg.Evicted(k)
		}
	})
}

// Keys lists what is currently held, for diagnostics.
func (p *Pool[K, V]) Keys() []K {
	p.mu.Lock()
	defer p.mu.Unlock()
	out := make([]K, 0, len(p.held))
	for k := range p.held {
		out = append(out, k)
	}
	return out
}

// Current is the value open for a key now, held or inside its grace.
//
// What a holder compares its own against: after a Drop and a fresh open, the
// value it was handed is no longer the one being served.
func (p *Pool[K, V]) Current(k K) (V, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	e, ok := p.held[k]
	if !ok {
		var zero V
		return zero, false
	}
	return e.value, true
}

// Held reports whether anybody is holding this key right now.
//
// Present in the map is not the same as held: a value inside its grace is still
// there and nobody has it.
func (p *Pool[K, V]) Held(k K) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	e, ok := p.held[k]
	return ok && e.refs > 0
}

// Drop tears a value down immediately, whoever is holding it.
//
// For the case the grace is wrong about: a credential the user has just
// revoked. Waiting for the idle timer would mean the key kept working for
// another minute.
func (p *Pool[K, V]) Drop(k K) {
	p.mu.Lock()
	e, ok := p.held[k]
	if ok {
		delete(p.held, k)
		if e.idle != nil {
			e.idle.Stop()
		}
	}
	p.mu.Unlock()

	if ok {
		e.cancel()
		if p.cfg.Dropped != nil {
			p.cfg.Dropped(k)
		}
	}
}
