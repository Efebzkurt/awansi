package ratelimit

import (
	"testing"
	"time"
)

// The limiter exists to stop a loop, not to pace a person.
func TestRateLimiterAllowsABurstAndThenStops(t *testing.T) {
	l := New(3, time.Minute)

	for i := 0; i < 3; i++ {
		if ok, _ := l.Allow("user-a"); !ok {
			t.Fatalf("request %d of 3 was refused", i+1)
		}
	}
	ok, retry := l.Allow("user-a")
	if ok {
		t.Fatal("the fourth request was allowed past a limit of three")
	}
	if retry <= 0 || retry > time.Minute {
		t.Fatalf("retry-after = %v, want something inside the window", retry)
	}
}

// One account's runaway tab must not cost another account its order entry.
func TestRateLimiterIsPerKey(t *testing.T) {
	l := New(1, time.Minute)

	if ok, _ := l.Allow("user-a"); !ok {
		t.Fatal("the first request was refused")
	}
	if ok, _ := l.Allow("user-a"); ok {
		t.Fatal("user-a was allowed a second request")
	}
	if ok, _ := l.Allow("user-b"); !ok {
		t.Fatal("user-b was refused because user-a had spent their budget")
	}
}

// The window has to actually roll, or a limiter is a one-way door.
func TestRateLimiterWindowExpires(t *testing.T) {
	l := New(1, 20*time.Millisecond)

	if ok, _ := l.Allow("k"); !ok {
		t.Fatal("the first request was refused")
	}
	if ok, _ := l.Allow("k"); ok {
		t.Fatal("a second request inside the window was allowed")
	}
	time.Sleep(25 * time.Millisecond)
	if ok, _ := l.Allow("k"); !ok {
		t.Fatal("a request after the window was still refused")
	}
}

// A nil limiter is not a closed door. The single-user loopback build has no
// accounts and no limits, and every call site would otherwise need a nil check.
func TestNilRateLimiterAllows(t *testing.T) {
	var l *Limiter
	if ok, _ := l.Allow("anyone"); !ok {
		t.Fatal("a nil limiter refused a request")
	}
}
