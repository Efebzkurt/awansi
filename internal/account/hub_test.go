package account

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// When somebody's private stream is opened, shared, and closed.
//
// The Hub is the same refcount-and-grace shape as feed.Registry, and hub.go
// says that symmetry is deliberate: the failure modes are already understood
// and the two halves of the terminal are read by the same person. What the
// symmetry did not come with is the registry's tests, it had none at all,
// which is the wrong half of the parallel to keep.
//
// The failures these are for: a connection closed under a tab that is still
// watching, and one left open for an account that has gone. Both are silent.

// pooled is a Hub that opens accounts without a credential store or an
// exchange, and evicts on a timescale a test can watch.
func pooled(t *testing.T) (*Hub, context.CancelFunc, *int) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	h := NewHub(ctx, nil, nil, false, slog.New(slog.NewTextHandler(io.Discard, nil)))
	h.grace = 20 * time.Millisecond
	// What is under test is the bookkeeping around a connection, not the
	// connection: the real goroutine dials an exchange.
	h.serve = func(context.Context, *Account) {}

	opened := 0
	var mu sync.Mutex
	h.build = func(k Key) (*Account, error) {
		mu.Lock()
		opened++
		mu.Unlock()
		return newAccount(k, nil, newRecordingLedger(), slog.New(slog.NewTextHandler(io.Discard, nil))), nil
	}
	// The pool reads the seams when it is built, so replacing one means
	// building it again.
	h.start()
	return h, cancel, &opened
}

func aKey() Key { return Key{UserID: uuid.New(), Venue: domain.Hyperliquid} }

// One connection per user per venue, however many tabs are open on it. A second
// private stream for the same account is a second set of frames and a second
// place for the venue's rate limit to be spent.
func TestHubSharesOneConnectionAcrossTabs(t *testing.T) {
	h, _, opened := pooled(t)
	k := aKey()

	a, relA, err := h.Acquire(k)
	if err != nil {
		t.Fatal(err)
	}
	defer relA()
	b, relB, err := h.Acquire(k)
	if err != nil {
		t.Fatal(err)
	}
	defer relB()

	if a != b {
		t.Error("two tabs on one account got two connections")
	}
	if *opened != 1 {
		t.Errorf("opened %d connections, want 1", *opened)
	}
}

// The key includes the user id, so there is no arrangement of arguments that
// hands one person another's connection.
func TestHubKeepsAccountsApart(t *testing.T) {
	h, _, opened := pooled(t)
	one, two := aKey(), aKey()

	a, relA, _ := h.Acquire(one)
	defer relA()
	b, relB, _ := h.Acquire(two)
	defer relB()

	if a == b {
		t.Fatal("two users got the same connection")
	}
	if *opened != 2 {
		t.Errorf("opened %d, want 2", *opened)
	}
}

// A connection outlives its last holder for a while, so a reload or a click
// between panels does not close a private stream and open it again a second
// later, which costs a reconnect and a fresh snapshot from the venue.
func TestAConnectionSurvivesItsLastHolderForAWhile(t *testing.T) {
	h, _, opened := pooled(t)
	k := aKey()

	_, release, _ := h.Acquire(k)
	release()

	// A quarter of the grace. Checking the instant after release cannot tell a
	// grace from no grace at all: the eviction runs on a timer's goroutine and
	// has not been scheduled yet either way.
	time.Sleep(5 * time.Millisecond)
	if got := h.live(); got != 1 {
		t.Fatalf("closed inside the grace; live = %d, want 1", got)
	}

	// Coming back inside the grace reuses it rather than reconnecting.
	_, rel2, _ := h.Acquire(k)
	defer rel2()
	if *opened != 1 {
		t.Errorf("opened %d connections, want 1, the grace did not hold it", *opened)
	}
}

// And is closed once nobody has come back. A stream left open is frames nobody
// reads and a venue's limit spent on an account that has gone.
func TestAConnectionIsClosedOnceNobodyComesBack(t *testing.T) {
	h, _, _ := pooled(t)
	k := aKey()

	_, release, _ := h.Acquire(k)
	release()

	waitFor(t, func() bool { return h.live() == 0 })
}

// A double release would drop the count below what is held and close a stream
// another tab is still drawing from. The releaser is a sync.Once for exactly
// this.
func TestReleasingOneHolderTwiceDoesNotCloseAnother(t *testing.T) {
	h, _, _ := pooled(t)
	k := aKey()

	_, releaseA, _ := h.Acquire(k)
	_, releaseB, _ := h.Acquire(k)

	releaseA()
	releaseA()
	releaseA()

	time.Sleep(40 * time.Millisecond) // past the grace, had the count gone to zero
	if got := h.live(); got != 1 {
		t.Fatalf("live = %d, want 1, a repeated release closed a held connection", got)
	}
	releaseB()
}

// The eviction re-checks under the lock, because a tab may arrive between the
// timer firing and the timer's work running.
func TestAHolderArrivingAsTheTimerFiresKeepsTheConnection(t *testing.T) {
	h, _, _ := pooled(t)
	k := aKey()

	for i := 0; i < 12; i++ {
		_, release, _ := h.Acquire(k)
		release()
		// Land somewhere around the grace, so some of these race the timer.
		time.Sleep(time.Duration(i%3) * 10 * time.Millisecond)

		acct, rel, err := h.Acquire(k)
		if err != nil {
			t.Fatalf("acquire %d: %v", i, err)
		}
		if acct == nil {
			t.Fatalf("acquire %d returned nothing", i)
		}

		// Held across the moment the timer runs. Asking only that Acquire
		// answered would pass with the re-check deleted: it would evict the
		// connection under this holder and open another on the next call.
		time.Sleep(40 * time.Millisecond)
		if got := h.live(); got != 1 {
			t.Fatalf("acquire %d: live = %d while still held, want 1", i, got)
		}
		rel()
	}
}

// A build that fails hands back nothing and leaves nothing behind: a key that
// will not decrypt must not occupy the slot its account would have had.
func TestAFailedOpenLeavesNothingHeld(t *testing.T) {
	h, _, _ := pooled(t)
	h.build = func(Key) (*Account, error) { return nil, errors.New("that key will not decrypt") }
	h.start()

	acct, release, err := h.Acquire(aKey())
	if err == nil {
		t.Fatal("a failed open answered without an error")
	}
	if acct != nil || release != nil {
		t.Error("a failed open handed back something to release")
	}
	if got := h.live(); got != 0 {
		t.Errorf("live = %d, want 0", got)
	}
}

// A request naming neither a user nor a venue is refused before anything is
// opened, there is no such thing as everybody's connection.
func TestAnIncompleteKeyIsRefused(t *testing.T) {
	h, _, opened := pooled(t)

	for _, k := range []Key{
		{},
		{UserID: uuid.New()},
		{Venue: domain.Hyperliquid},
	} {
		if _, _, err := h.Acquire(k); err == nil {
			t.Errorf("%+v was accepted", k)
		}
	}
	if *opened != 0 {
		t.Errorf("opened %d connections for keys that name nothing", *opened)
	}
}

// live is how many connections the hub is holding.
func (h *Hub) live() int { return len(h.accounts.Keys()) }

// waitFor spins until cond holds, or fails the test.
func waitFor(t *testing.T, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(time.Millisecond)
	}
	t.Fatal("condition never became true")
}

// A tab holding an account that has been dropped, because its key was saved
// again over it, can tell, and the account it acquires next is a new one that
// its old release does not take away.
func TestHubSaysWhenAHeldAccountWasReplaced(t *testing.T) {
	h, _, opened := pooled(t)
	k := aKey()

	old, relOld, _ := h.Acquire(k)
	if !h.Serving(k, old) {
		t.Fatal("the account just acquired is not the one being served")
	}
	h.Drop(k)
	if h.Serving(k, old) {
		t.Fatal("a dropped account still reads as served")
	}
	cur, relCur, _ := h.Acquire(k)
	defer relCur()
	if cur == old || *opened != 2 {
		t.Fatalf("the replacement is the dropped account (opened %d)", *opened)
	}
	relOld()
	time.Sleep(60 * time.Millisecond)
	if !h.Serving(k, cur) {
		t.Error("the old holder's release closed the replacement under its new holder")
	}
}
