package pool

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"
)

// The lifetime of a shared connection, which is what this is for.
//
// Every failure here is silent in production. A socket closed under somebody
// still watching is a chart that stops updating with no error anywhere; one
// never closed is a connection the box holds for a market nobody is looking at,
// spent against a venue's limit. Neither throws, and the only detector is a
// person noticing something stale.

type opener struct {
	mu       sync.Mutex
	built    int
	discards int
	// gate holds Build open and arrived says somebody is in it, so a test can
	// arrange two callers inside it at once.
	gate    chan struct{}
	arrived chan struct{}
}

// counting is a pool over integers, which is enough to tell one value from
// another and cheap enough to build a thousand of.
func counting(t *testing.T, grace time.Duration) (*Pool[string, int], *opener) {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	o := &opener{}
	p := New(ctx, Config[string, int]{
		Grace: grace,
		Build: func(string) (int, error) {
			if o.gate != nil {
				o.arrived <- struct{}{}
				<-o.gate
			}
			o.mu.Lock()
			defer o.mu.Unlock()
			o.built++
			return o.built, nil
		},
		Discard: func(int) {
			o.mu.Lock()
			defer o.mu.Unlock()
			o.discards++
		},
	})
	return p, o
}

func (o *opener) opens() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.built
}

func (o *opener) discarded() int {
	o.mu.Lock()
	defer o.mu.Unlock()
	return o.discards
}

// One open per key, however many holders. A second connection for one market is
// a second set of frames and a second connection spent for nothing.
func TestOneValuePerKey(t *testing.T) {
	p, o := counting(t, time.Minute)

	a, relA, err := p.Acquire("btc")
	if err != nil {
		t.Fatal(err)
	}
	defer relA()
	b, relB, err := p.Acquire("btc")
	if err != nil {
		t.Fatal(err)
	}
	defer relB()

	if a != b {
		t.Errorf("two holders got %v and %v", a, b)
	}
	if o.opens() != 1 {
		t.Errorf("opened %d, want 1", o.opens())
	}
}

func TestDifferentKeysAreDifferentValues(t *testing.T) {
	p, o := counting(t, time.Minute)

	a, relA, _ := p.Acquire("btc")
	defer relA()
	b, relB, _ := p.Acquire("eth")
	defer relB()

	if a == b {
		t.Fatal("two keys shared one value")
	}
	if o.opens() != 2 {
		t.Errorf("opened %d, want 2", o.opens())
	}
}

// Build runs without the lock, so two callers arriving together on a cold key
// both build. One wins the map; the loser's value has to be handed back or it
// is a socket nobody will ever close.
func TestTwoCallersRacingOnAColdKeyGetOneValue(t *testing.T) {
	p, o := counting(t, time.Minute)
	o.gate = make(chan struct{})
	o.arrived = make(chan struct{}, 2)

	var wg sync.WaitGroup
	got := make([]int, 2)
	rel := make([]func(), 2)
	for i := range got {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			v, r, err := p.Acquire("btc")
			if err != nil {
				t.Error(err)
				return
			}
			got[i], rel[i] = v, r
		}(i)
	}

	// Let both reach Build before either leaves it. Closing the gate on a timer
	// would usually let the first finish alone, and the test would then pass
	// while never touching the window it is named for.
	<-o.arrived
	<-o.arrived
	close(o.gate)
	wg.Wait()

	if got[0] != got[1] {
		t.Errorf("racing callers got %v and %v", got[0], got[1])
	}
	if o.opens() != 2 {
		t.Errorf("built %d, want 2, the race is the point of this test", o.opens())
	}
	if o.discarded() != 1 {
		t.Errorf("discarded %d, want the one that lost", o.discarded())
	}
	for _, r := range rel {
		if r != nil {
			r()
		}
	}
}

// A build that fails hands back nothing and leaves nothing behind: a key that
// will not open must not occupy the slot its value would have had.
func TestAFailedBuildLeavesNothingHeld(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	p := New(ctx, Config[string, int]{
		Build: func(string) (int, error) { return 0, errors.New("that key will not decrypt") },
	})

	v, release, err := p.Acquire("btc")
	if err == nil {
		t.Fatal("a failed build answered without an error")
	}
	if v != 0 || release != nil {
		t.Error("a failed build handed back something to release")
	}
	if got := len(p.Keys()); got != 0 {
		t.Errorf("holding %d keys after a failed build", got)
	}
}

// A value outlives its last holder for a while, so coming back to a key just
// left is instant rather than a reconnect.
func TestAValueSurvivesItsLastHolderForAWhile(t *testing.T) {
	p, o := counting(t, 50*time.Millisecond)

	_, release, _ := p.Acquire("btc")
	release()

	time.Sleep(10 * time.Millisecond)
	if got := len(p.Keys()); got != 1 {
		t.Fatalf("closed inside the grace; holding %d, want 1", got)
	}

	_, rel2, _ := p.Acquire("btc")
	defer rel2()
	if o.opens() != 1 {
		t.Errorf("opened %d, want 1, the grace did not hold it", o.opens())
	}
}

func TestAValueIsClosedOnceNobodyComesBack(t *testing.T) {
	p, _ := counting(t, 10*time.Millisecond)

	_, release, _ := p.Acquire("btc")
	release()

	waitFor(t, func() bool { return len(p.Keys()) == 0 })
}

// The context handed to Serve is cancelled on eviction, and that cancellation
// is what closes the socket. A pool that forgets it believes it has closed a
// connection it has not.
func TestEvictionCancelsWhatIsServing(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	done := make(chan struct{})
	p := New(ctx, Config[string, int]{
		Grace: 10 * time.Millisecond,
		Build: func(string) (int, error) { return 1, nil },
		Serve: func(c context.Context, _ string, _ int) {
			<-c.Done()
			close(done)
		},
	})

	_, release, _ := p.Acquire("btc")
	release()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("a value was evicted and its goroutine was never told")
	}
}

// A double release would drop the count below what is held and close a
// connection another holder is still reading from.
func TestReleasingOneHolderTwiceDoesNotCloseAnother(t *testing.T) {
	p, _ := counting(t, 20*time.Millisecond)

	_, releaseA, _ := p.Acquire("btc")
	_, releaseB, _ := p.Acquire("btc")

	releaseA()
	releaseA()
	releaseA()

	time.Sleep(60 * time.Millisecond) // past the grace, had the count gone to zero
	if got := len(p.Keys()); got != 1 {
		t.Fatalf("holding %d, want 1, a repeated release closed a held value", got)
	}
	releaseB()
}

// The eviction re-checks under the lock, because a holder may arrive between
// the timer firing and the timer's work running.
func TestAHolderArrivingAsTheTimerFiresKeepsTheValue(t *testing.T) {
	p, _ := counting(t, 20*time.Millisecond)

	for i := 0; i < 12; i++ {
		_, release, _ := p.Acquire("btc")
		release()
		time.Sleep(time.Duration(i%3) * 10 * time.Millisecond)

		_, rel, err := p.Acquire("btc")
		if err != nil {
			t.Fatalf("acquire %d: %v", i, err)
		}
		// Held across the moment the timer runs.
		time.Sleep(40 * time.Millisecond)
		if got := len(p.Keys()); got != 1 {
			t.Fatalf("acquire %d: holding %d while still held, want 1", i, got)
		}
		rel()
	}
}

// Present is not the same as held. A value inside its grace is still in the map
// and nobody has it, which is the difference the sweep asks about.
func TestHeldIsAboutHoldersRatherThanPresence(t *testing.T) {
	p, _ := counting(t, time.Minute)

	_, release, _ := p.Acquire("btc")
	if !p.Held("btc") {
		t.Error("a value with a holder reported as unheld")
	}
	release()
	if p.Held("btc") {
		t.Error("a value inside its grace reported as held")
	}
	if len(p.Keys()) != 1 {
		t.Error("a value inside its grace was already gone from the map")
	}
	if p.Held("eth") {
		t.Error("a key that was never opened reported as held")
	}
}

// Drop is for the case the grace is wrong about: a credential just revoked,
// where waiting a minute means the key keeps working for a minute.
func TestDropClosesEvenWhileHeld(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)

	done := make(chan struct{})
	p := New(ctx, Config[string, int]{
		Grace: time.Hour,
		Build: func(string) (int, error) { return 1, nil },
		Serve: func(c context.Context, _ string, _ int) { <-c.Done(); close(done) },
	})

	_, release, _ := p.Acquire("btc")
	p.Drop("btc")

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("a dropped value was never told to stop")
	}
	if got := len(p.Keys()); got != 0 {
		t.Errorf("holding %d after a drop", got)
	}

	// And the holder's release afterwards is harmless rather than a second
	// eviction of whatever took its place.
	release()
	if got := len(p.Keys()); got != 0 {
		t.Errorf("holding %d after releasing a dropped value", got)
	}
}

func TestDroppingSomethingNotHeldSaysNothing(t *testing.T) {
	p, _ := counting(t, time.Minute)
	p.Drop("never-opened")
	if got := len(p.Keys()); got != 0 {
		t.Errorf("holding %d after dropping a key that was never opened", got)
	}
}

// A hundred goroutines on one key, opening and releasing. Run under -race in
// CI, which is where a lock discipline this small actually gets tested.
func TestManyHoldersAtOnce(t *testing.T) {
	p, _ := counting(t, 5*time.Millisecond)

	var wg sync.WaitGroup
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for j := 0; j < 20; j++ {
				_, release, err := p.Acquire("btc")
				if err != nil {
					t.Error(err)
					return
				}
				release()
			}
		}()
	}
	wg.Wait()

	waitFor(t, func() bool { return len(p.Keys()) == 0 })
}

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

// A holder of a dropped value letting go after somebody opened its successor
// lets go of the old one, not the new. Releases were counted by key, so the
// late release took the new value's only holder away, and it was closed under
// the tab still reading it once the grace ran out.
func TestALateReleaseAfterADropLeavesTheSuccessorHeld(t *testing.T) {
	p, o := counting(t, 20*time.Millisecond)

	_, old, _ := p.Acquire("btc")
	p.Drop("btc")
	v, cur, _ := p.Acquire("btc")
	defer cur()
	if o.opens() != 2 {
		t.Fatalf("opened %d, want the successor opened anew", o.opens())
	}
	old()
	if !p.Held("btc") {
		t.Fatal("the successor lost its holder to the dropped value's release")
	}
	time.Sleep(60 * time.Millisecond)
	if got, ok := p.Current("btc"); !ok || got != v {
		t.Errorf("current %v %v, want the successor %v still open", got, ok, v)
	}
}

// Current is what a holder checks its value against: after a drop and a new
// open, the value it holds is no longer the one being served.
func TestCurrentNamesTheValueBeingServed(t *testing.T) {
	p, _ := counting(t, time.Minute)
	if _, ok := p.Current("btc"); ok {
		t.Error("a key never opened has a current value")
	}
	a, rel, _ := p.Acquire("btc")
	defer rel()
	if got, ok := p.Current("btc"); !ok || got != a {
		t.Errorf("current %v %v, want %v", got, ok, a)
	}
	p.Drop("btc")
	if _, ok := p.Current("btc"); ok {
		t.Error("a dropped key still has a current value")
	}
}
