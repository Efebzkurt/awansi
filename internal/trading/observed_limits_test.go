package trading

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

// A tab reports the same order every two seconds while it rests. Each report
// used to be queued behind the one before it, so the waits grew past the
// request's 20 s limit and every report failed.
func TestSeenReportsDoNotQueueBehindOneAnother(t *testing.T) {
	var l seenLimits
	user := uuid.New()
	start := time.Date(2026, 12, 12, 21, 28, 44, 0, time.UTC)

	if ok, wait := l.take(user, "o1", start); !ok || wait != 0 {
		t.Fatalf("the first report: ok %v wait %v, want asked at once", ok, wait)
	}
	// A second report inside seenEvery waits for the end of it, not dropped:
	// it may be the fill.
	ok, wait := l.take(user, "o1", start.Add(500*time.Millisecond))
	if !ok || wait != 1500*time.Millisecond {
		t.Fatalf("a report a moment after: ok %v wait %v, want held 1.5s", ok, wait)
	}
	// Reports while that question is still waiting are covered by it.
	for i := 1; i <= 20; i++ {
		ok, wait := l.take(user, "o1", start.Add(500*time.Millisecond+time.Duration(i)*50*time.Millisecond))
		if ok || wait != 0 {
			t.Fatalf("report %d while one waits: ok %v wait %v, want covered by the one waiting", i, ok, wait)
		}
	}
	// Once that question has been asked, the next report waits at most
	// seenEvery, however many came before.
	for i := 0; i < 15; i++ {
		_, wait := l.take(user, "o1", start.Add(time.Duration(2+2*i)*time.Second+100*time.Millisecond))
		if wait > seenEvery {
			t.Fatalf("report %d waits %v, more than %v", i, wait, seenEvery)
		}
	}
}
