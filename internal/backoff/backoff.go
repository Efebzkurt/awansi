package backoff

import "time"

// Schedule is a retry delay schedule: double from Start to Max, with
// jitter, reset on a connection that lasted.
//
// Split out as a plain struct with an injectable random source because it is
// the only part of reconnecting that has a right answer worth testing, and
// testing it through a real socket would mean waiting minutes to observe a
// sequence that takes microseconds to compute.
type Schedule struct {
	Start time.Duration
	Max   time.Duration

	// Jitter is the fraction added on top of the current delay, drawn per
	// attempt. The Python this ports uses 0.25, so a 4s delay lands somewhere in
	// [4s, 5s). The point is not politeness to the exchange, it is that a
	// terminal holding six sockets to the same venue must not retry all six on
	// the same tick after a network blip.
	Jitter float64

	// Rand returns a value in [0,1). nil means math/rand.
	Rand func() float64

	cur time.Duration
}

func (b *Schedule) start() time.Duration {
	if b.Start <= 0 {
		return time.Second
	}
	return b.Start
}

func (b *Schedule) max() time.Duration {
	if b.Max <= 0 {
		return 60 * time.Second
	}
	return b.Max
}

// Next returns the delay to wait before the next attempt, then doubles.
func (b *Schedule) Next() time.Duration {
	if b.cur <= 0 {
		b.cur = b.start()
	}
	d := b.cur

	if b.Jitter > 0 {
		r := 0.0
		if b.Rand != nil {
			r = b.Rand()
		}
		d = time.Duration(float64(d) * (1.0 + r*b.Jitter))
	}

	if b.cur < b.max() {
		b.cur *= 2
		if b.cur > b.max() {
			b.cur = b.max()
		}
	}
	return d
}

// Reset returns the schedule to its start. Called after a connection that
// stayed up long enough to count, so a socket that drops once an hour does not
// creep toward minute-long reconnects over a day.
func (b *Schedule) Reset() { b.cur = 0 }
