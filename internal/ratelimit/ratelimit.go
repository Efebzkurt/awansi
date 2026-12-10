// Package ratelimit is a fixed-window request counter.
package ratelimit

import (
	"sync"
	"time"
)

// Limiter is a fixed-window counter, keyed by whatever the caller decides
// identifies a client.
//
// A window rather than a token bucket, because the failure it exists to stop is
// a runaway loop rather than a burst: bursts are what trading looks like, and a
// bucket that smooths them would refuse the four orders somebody meant to send
// in a second while permitting a steady thousand an hour that nobody did.
//
// Windows are swept lazily. A map keyed by user id would otherwise grow for the
// lifetime of the process, which for a long-running daemon is a leak with a
// slow fuse.
type Limiter struct {
	limit  int
	window time.Duration

	mu    sync.Mutex
	seen  map[string]*window
	swept time.Time
}

type window struct {
	count int
	start time.Time
}

func New(limit int, per time.Duration) *Limiter {
	return &Limiter{
		limit: limit, window: per,
		seen:  make(map[string]*window),
		swept: time.Now(),
	}
}

// Allow records one request and reports whether it is within the limit, along
// with how long until the window resets.
func (l *Limiter) Allow(key string) (bool, time.Duration) {
	if l == nil || l.limit <= 0 {
		return true, 0
	}
	now := time.Now()

	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.swept) > 10*l.window {
		for k, w := range l.seen {
			if now.Sub(w.start) > l.window {
				delete(l.seen, k)
			}
		}
		l.swept = now
	}

	w, ok := l.seen[key]
	if !ok || now.Sub(w.start) >= l.window {
		l.seen[key] = &window{count: 1, start: now}
		return true, 0
	}
	w.count++
	if w.count > l.limit {
		return false, l.window - now.Sub(w.start)
	}
	return true, 0
}
