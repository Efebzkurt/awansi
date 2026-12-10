// What time it is on the venue's clock.
//
// Its own file because it is one idea and it is not obvious. The two clocks are
// not the same and the difference is not small: the machine this was written on
// ran 2.8 seconds ahead of the exchange, and rolling candles on it closed every bar
// that much early, the trades from the end of the bar then arrived for a
// boundary already reported closed and were dropped as late, so the bar closed
// at a price the market had already left while the next one opened where it
// really was. Every boundary showed a gap the venue's own data does not have.

package feed

import "time"

// skewWindowMS is how long one measurement of the venue clock offset stands
// before the running minimum starts again.
//
// A minute, because the number it tracks can move: NTP steps the clock, a
// laptop comes back from sleep. A minimum that never restarts can only ever
// travel one way, and would hold a correction made an hour ago forever.
const skewWindowMS = 60_000

// onMessage runs on the socket goroutine.
// noteClock folds one (received, stamped) pair into the venue clock offset.
//
// The gap between the two is this machine's clock error plus however long the
// frame spent on the wire. Wire time is never negative, so the smallest gap
// seen is the closest thing to the clock error on its own, a running minimum
// rather than an average, which every slow frame would drag upward.
//
// This exists because the two clocks are not the same and the difference is not
// small. The machine this was written on ran 2.8 seconds ahead of the exchange.
// Rolling candles on it closed every bar 2.8 seconds early: the trades from the
// end of the candle then arrived for a boundary already reported closed and
// were dropped as late, so the bar closed at a price the market had already
// left while the next one opened where it really was. Every boundary showed a
// gap that the venue's own data does not have.
//
// Learned from the stream rather than asked for over REST: the frames are
// already arriving and already stamped, so this costs one subtraction and
// stays correct while a fetched offset would go stale.
func (f *Feed) noteClock(recvMS, stampMS int64) {
	if recvMS <= 0 || stampMS <= 0 {
		return
	}
	d := recvMS - stampMS

	f.mu.Lock()
	defer f.mu.Unlock()
	if !f.haveSkew || recvMS-f.skewAtMS > skewWindowMS {
		f.skewMS, f.skewAtMS, f.haveSkew = d, recvMS, true
		return
	}
	if d < f.skewMS {
		f.skewMS = d
	}
}

// venueNow is what time it is on the venue's clock.
//
// Falls back to the local clock until a frame has been seen, which is the only
// window where nothing better is known. Nothing is folded before then either,
// so there is no bar for it to close early.
func (f *Feed) venueNow() int64 {
	now := time.Now().UnixMilli()
	f.mu.RLock()
	defer f.mu.RUnlock()
	if !f.haveSkew {
		return now
	}
	return now - f.skewMS
}
