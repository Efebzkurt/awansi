package ttlcache

import (
	"errors"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// The defect this type exists to fix, stated as a test.
//
// Two of the three caches held one mutex across their network call, so a slow
// venue held up every other venue's lookup for as long as the request timeout
// allowed. This is the assertion that says it does not any more: a fetch for
// one key that never returns must not delay a fetch for another.
func TestOneSlowKeyDoesNotHoldUpAnother(t *testing.T) {
	c := New[string, int](time.Minute)

	stuck := make(chan struct{})
	defer close(stuck)

	go func() {
		_, _ = c.Get("slow", func() (int, error) {
			<-stuck
			return 1, nil
		})
	}()

	// Give the slow fetch time to be the one holding whatever it holds.
	waitFor(t, func() bool { return c.entryFor("slow").fetching() })

	done := make(chan int, 1)
	go func() {
		v, _ := c.Get("quick", func() (int, error) { return 2, nil })
		done <- v
	}()

	select {
	case v := <-done:
		if v != 2 {
			t.Errorf("quick fetch answered %d, want 2", v)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a fetch for one key was blocked by a fetch for another")
	}
}

// The part of the old shape that was worth keeping. Two callers wanting the
// same key at the same time queue rather than both calling out, which is what
// stops a cold start firing three identical requests at one exchange.
func TestTwoCallersForOneKeyFetchOnce(t *testing.T) {
	c := New[string, int](time.Minute)

	var calls atomic.Int32
	release := make(chan struct{})
	fetch := func() (int, error) {
		calls.Add(1)
		<-release
		return 7, nil
	}

	var wg sync.WaitGroup
	got := make([]int, 2)
	for i := range got {
		wg.Add(1)
		go func() {
			defer wg.Done()
			got[i], _ = c.Get("k", fetch)
		}()
	}

	waitFor(t, func() bool { return calls.Load() == 1 })
	close(release)
	wg.Wait()

	if n := calls.Load(); n != 1 {
		t.Errorf("the upstream was called %d times, want 1", n)
	}
	if got[0] != 7 || got[1] != 7 {
		t.Errorf("callers got %v, want both 7", got)
	}
}

func TestAFreshValueIsNotRefetched(t *testing.T) {
	c := New[string, int](time.Minute)
	var calls int
	fetch := func() (int, error) { calls++; return 3, nil }

	for i := 0; i < 3; i++ {
		if v, err := c.Get("k", fetch); v != 3 || err != nil {
			t.Fatalf("get = %v, %v", v, err)
		}
	}
	if calls != 1 {
		t.Errorf("fetched %d times, want 1", calls)
	}
}

// An hours-old symbol list is almost entirely right, and no list at all is an
// empty picker. A watchlist five seconds behind is still a watchlist.
func TestAFailedFetchIsAnsweredWithWhatIsHeld(t *testing.T) {
	c := New[string, int](time.Millisecond)

	if _, err := c.Get("k", func() (int, error) { return 5, nil }); err != nil {
		t.Fatalf("first get: %v", err)
	}
	time.Sleep(5 * time.Millisecond) // let it go stale

	v, err := c.Get("k", func() (int, error) { return 0, errors.New("the venue is down") })
	if err != nil {
		t.Errorf("err = %v, want the stale value instead", err)
	}
	if v != 5 {
		t.Errorf("value = %d, want the held 5", v)
	}
}

// Only a failure with nothing held at all is an error.
func TestAFailedFetchWithNothingHeldIsAnError(t *testing.T) {
	c := New[string, int](time.Minute)
	if _, err := c.Get("k", func() (int, error) { return 0, errors.New("down") }); err == nil {
		t.Error("a cold cache answered a failed fetch without an error")
	}
}

// CacheOK is what the coin ranking uses: a nil list means the answer never
// really arrived, and holding one for six hours would be holding a failure.
func TestAValueTheCacheRefusesIsNotHeld(t *testing.T) {
	c := New[string, []int](time.Minute)
	c.CacheOK = func(l []int) bool { return l != nil }

	var calls int
	fetch := func() ([]int, error) { calls++; return nil, nil }

	for i := 0; i < 2; i++ {
		if v, err := c.Get("k", fetch); v != nil || err != nil {
			t.Fatalf("get = %v, %v, the nil should still reach the caller", v, err)
		}
	}
	if calls != 2 {
		t.Errorf("fetched %d times, want 2, a refused value must not count as held", calls)
	}
}

// Peek never fetches. The watchlist reads it on the loop that also writes to
// the socket, where a round trip would stall every chart in the tab.
func TestPeekNeverFetches(t *testing.T) {
	c := New[string, int](time.Minute)

	if v, fresh := c.Peek("k"); v != 0 || fresh {
		t.Errorf("peek on an empty cache = %d, %v; want 0, false", v, fresh)
	}
	if _, err := c.Get("k", func() (int, error) { return 9, nil }); err != nil {
		t.Fatal(err)
	}
	if v, fresh := c.Peek("k"); v != 9 || !fresh {
		t.Errorf("peek = %d, %v; want 9, true", v, fresh)
	}
}

func TestRefreshReplacesInTheBackground(t *testing.T) {
	c := New[string, int](time.Millisecond)

	if _, err := c.Get("k", func() (int, error) { return 1, nil }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)

	c.Refresh("k", func() (int, error) { return 2, nil })
	waitFor(t, func() bool { v, _ := c.Peek("k"); return v == 2 })
}

// One refresh at a time per key. The watchlist ticks four times a second and
// would otherwise start a new fetch on every one of them.
func TestOnlyOneRefreshRunsPerKey(t *testing.T) {
	c := New[string, int](time.Millisecond)

	var calls atomic.Int32
	release := make(chan struct{})
	fetch := func() (int, error) {
		calls.Add(1)
		<-release
		return 1, nil
	}

	c.Refresh("k", fetch)
	waitFor(t, func() bool { return calls.Load() == 1 })
	for i := 0; i < 5; i++ {
		c.Refresh("k", fetch)
	}
	if n := calls.Load(); n != 1 {
		t.Errorf("%d refreshes started, want 1", n)
	}
	close(release)
}

// A venue that just failed is retried on the TTL rather than on every tick of
// whatever is asking.
func TestAFailedRefreshPushesTheClockBack(t *testing.T) {
	c := New[string, int](time.Second)

	if _, err := c.Get("k", func() (int, error) { return 1, nil }); err != nil {
		t.Fatal(err)
	}
	before := c.entryFor("k").when()

	c.Refresh("k", func() (int, error) { return 0, errors.New("down") })
	waitFor(t, func() bool { return c.entryFor("k").when().Before(before) })

	if v, _ := c.Peek("k"); v != 1 {
		t.Errorf("value = %d, want the held 1, a failed refresh must not clear it", v)
	}
}

// RefreshOK is what the tickers use: the background pass keeps a list only when
// it has rows in it, and leaves the entry stale otherwise.
func TestARefreshTheCacheRefusesLeavesTheEntryAlone(t *testing.T) {
	c := New[string, []int](time.Millisecond)
	c.RefreshOK = func(l []int) bool { return len(l) > 0 }

	if _, err := c.Get("k", func() ([]int, error) { return []int{1}, nil }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)

	done := make(chan struct{})
	c.Refresh("k", func() ([]int, error) { close(done); return nil, nil })
	<-done
	// Nothing to wait for: the assertion is that nothing changed.
	time.Sleep(20 * time.Millisecond)

	v, fresh := c.Peek("k")
	if len(v) != 1 || v[0] != 1 {
		t.Errorf("value = %v, want the held [1]", v)
	}
	if fresh {
		t.Error("an empty refresh marked the entry fresh, so the next tick will not retry")
	}
}

func TestOnStoreRunsForEveryValueKept(t *testing.T) {
	c := New[string, int](time.Millisecond)

	var mu sync.Mutex
	var seen []int
	c.OnStore = func(_ string, v int) {
		mu.Lock()
		seen = append(seen, v)
		mu.Unlock()
	}

	if _, err := c.Get("k", func() (int, error) { return 1, nil }); err != nil {
		t.Fatal(err)
	}
	time.Sleep(5 * time.Millisecond)
	c.Refresh("k", func() (int, error) { return 2, nil })
	waitFor(t, func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(seen) == 2
	})

	mu.Lock()
	defer mu.Unlock()
	if seen[0] != 1 || seen[1] != 2 {
		t.Errorf("OnStore saw %v, want [1 2], both the fetch and the refresh", seen)
	}
}

// --- helpers -----------------------------------------------------------------

// fetching reports whether a fetch is currently holding this key.
func (e *cacheEntry[V]) fetching() bool {
	if e.fetch.TryLock() {
		e.fetch.Unlock()
		return false
	}
	return true
}

func (e *cacheEntry[V]) when() time.Time {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.at
}

// waitFor spins until cond holds, or fails the test.
//
// Polling rather than a channel because what is being waited on is a goroutine
// somewhere else reaching a state, and a test that hangs says less than one
// that says which condition never became true.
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
