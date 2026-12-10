package server

import "time"

// How long an order waits for a price nobody was receiving, how often it
// looks, and how long the market is kept on the mark board afterwards.
//
// Variables so a test need not wait out four seconds.
var (
	markWait = 4 * time.Second
	markPoll = 100 * time.Millisecond
	markHold = time.Minute
)

// awaitMark is the order's price: now, or after asking the venue for it.
//
// The order path prices against what the daemon is already receiving, the
// board's last trade or the newest mark, and refused when there was none.
// There was none more often than the comment on markPrice supposed: a tab
// whose socket to the daemon had gone quiet still showed its chart, the
// feed behind it stopped idle, and the order was turned away with "open it on
// a chart" while it was on one. On 2026-11-29 that was the dev server's hot
// reload; a laptop waking or a network moving does the same.
//
// So a market with no current price is put on the mark board, which is one
// shared connection the venue answers with a mark every second or so, and
// the order waits up to `wait` for it. Held for `hold` after, so the next
// order on it is priced at once, then let go the way any watcher lets go.
//
// Still refused when nothing arrives in time: a price that will not come is
// not one to size against. `watch` is nil where the venue has no mark board.
func awaitMark(now func() (float64, error), watch func() func(), wait, poll, hold time.Duration) (float64, error) {
	price, err := now()
	if err == nil || watch == nil {
		return price, err
	}
	release := watch()
	time.AfterFunc(hold, release)
	deadline := time.Now().Add(wait)
	for time.Now().Before(deadline) {
		time.Sleep(poll)
		if p, e := now(); e == nil {
			return p, nil
		}
	}
	return 0, err
}
