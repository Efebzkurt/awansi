// What a tab saw happen to an order, passed on so the ledger can follow.
//
// The daemon holds no account socket; the tab does, see
// domain.AccountSource. When it sees one of this terminal's orders end or
// fill it says which, and the daemon asks the venue about that order and
// records the answer, see account.Observe. A fill on an entry carrying a
// bracket is how the bracket gets placed within a second of the fill while a
// tab is open.
//
// The tab says only which order to look at. What happened is the venue's to
// say: a browser is somebody else's computer, and nothing it sends is taken as
// a fact about an account. Asking costs two weight on one server IP, so the
// asking is bounded: twenty orders a request, one question per order every few
// seconds, and a budget per user per minute.

package trading

import (
	"context"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Seen names one order a tab saw end or fill, by whichever id it holds.
type Seen struct {
	VenueOrderID  string `json:"venue_order_id"`
	ClientOrderID string `json:"coid"`
}

// The bounds on asking. Vars so a test can move them.
var (
	// seenPerRequest is how many orders one report may name.
	seenPerRequest = 20
	// seenEvery is how soon the same order may be asked about again. A report
	// inside it waits for it rather than being dropped: an order moved and then
	// filled a second later is reported twice, and the second report is the
	// fill. Dropped, its bracket waited on the entry watcher, live on
	// 2026-11-24.
	seenEvery = 2 * time.Second
	// seenPerMinute is how many questions one user's tabs may cause a minute.
	seenPerMinute = 30
)

// seenLimits is what has been asked lately. The zero value is ready.
type seenLimits struct {
	mu    sync.Mutex
	asked map[string]time.Time      // by user and order
	spent map[uuid.UUID][]time.Time // by user, the last minute's questions
}

// take reports whether one more question about this order may be asked, and
// counts it if so. wait is how long to hold it first, when this order was
// asked about a moment ago: the question is put off to the end of seenEvery,
// not dropped.
//
// A report that comes while a question is already put off is the one it
// covers, since that question is asked after the report: it is not queued
// behind it. Queued, a tab reporting every two seconds pushed each wait two
// seconds past the last, until they ran into the request's 20 s limit and
// failed, live in the app on 2026-12-12.
func (l *seenLimits) take(user uuid.UUID, id string, now time.Time) (ok bool, wait time.Duration) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.asked == nil {
		l.asked = map[string]time.Time{}
		l.spent = map[uuid.UUID][]time.Time{}
	}
	key := user.String() + ":" + id
	if at, seen := l.asked[key]; seen && at.After(now) {
		return false, 0
	} else if seen && now.Sub(at) < seenEvery {
		wait = seenEvery - now.Sub(at)
		now = at.Add(seenEvery)
	}
	cut := now.Add(-time.Minute)
	list := l.spent[user]
	i := 0
	for i < len(list) && list[i].Before(cut) {
		i++
	}
	list = list[i:]
	if len(list) >= seenPerMinute {
		l.spent[user] = list
		return false, 0
	}
	l.spent[user] = append(list, now)
	l.asked[key] = now
	// Forget orders not asked about for a minute, so the map stays the size
	// of what is in flight.
	for k, at := range l.asked {
		if now.Sub(at) > time.Minute {
			delete(l.asked, k)
		}
	}
	return true, wait
}

// Observed asks the venue about the orders a tab saw end or fill, and reports
// how many it asked about. An order this user does not own, or one the ledger
// has already settled with nothing left to do, is passed over without a word:
// the tab sees every order on the account, including ones placed in the
// venue's own app.
func (s *Service) Observed(ctx context.Context, userID uuid.UUID, venue domain.Venue, seen []Seen) (int, error) {
	if len(seen) > seenPerRequest {
		seen = seen[:seenPerRequest]
	}
	var rows []store.OrderRow
	var hold time.Duration
	now := time.Now()
	for _, o := range seen {
		row, ok := s.seenRow(ctx, userID, venue, o)
		if !ok || !worthAsking(row) {
			continue
		}
		ok, wait := s.seen.take(userID, row.ID.String(), now)
		if !ok {
			continue
		}
		if wait > hold {
			hold = wait
		}
		rows = append(rows, row)
	}
	// An order asked about a moment ago is asked again once the moment has
	// passed. The tab does not wait on this answer.
	if hold > 0 {
		select {
		case <-ctx.Done():
			return 0, ctx.Err()
		case <-time.After(hold):
		}
	}
	if len(rows) == 0 {
		return 0, nil
	}

	acct, release, err := s.Open(userID, venue)
	if err != nil {
		return 0, err
	}
	defer release()
	asked := 0
	for _, row := range rows {
		if _, err := acct.Observe(ctx, row); err != nil {
			s.Log.Warn("asking about an order a tab saw", "order", row.ID, "err", err)
			continue
		}
		asked++
	}
	return asked, nil
}

// seenRow is the ledger row behind an order a tab named, by the venue's id
// first and ours second.
func (s *Service) seenRow(ctx context.Context, userID uuid.UUID, venue domain.Venue, o Seen) (store.OrderRow, bool) {
	if o.VenueOrderID != "" {
		if row, err := s.Ledger.OrderByVenueID(ctx, userID, venue, o.VenueOrderID); err == nil {
			return row, true
		}
	}
	if o.ClientOrderID != "" {
		if row, err := s.Ledger.OrderByClientID(ctx, userID, venue, o.ClientOrderID); err == nil {
			return row, true
		}
	}
	return store.OrderRow{}, false
}

// worthAsking reports whether the ledger still has something to learn about
// an order: one it holds as live, or an entry that filled and may still be
// waiting for its bracket. One already settled has nothing to learn, and the
// tab reports every order it sees end, settled or not.
func worthAsking(row store.OrderRow) bool {
	if !row.Status.Done() {
		return true
	}
	return row.Purpose == domain.PurposeEntry && !row.ReduceOnly && row.FilledQty > 0 &&
		(row.TakeProfit > 0 || row.StopLoss > 0)
}
