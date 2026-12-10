package wsconn

import (
	"context"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/efebzkurt/awansi/internal/backoff"
)

// testServer is a websocket endpoint whose behaviour each test controls.
// Running against a real socket rather than a mocked one is deliberate: the
// contract being tested is about disconnects, and a fake that never really
// disconnects proves nothing about the thing that goes wrong in production.
type testServer struct {
	*httptest.Server
	conns   atomic.Int64
	handler func(ctx context.Context, c *websocket.Conn, n int64)
}

func newTestServer(t *testing.T, h func(ctx context.Context, c *websocket.Conn, n int64)) *testServer {
	t.Helper()
	ts := &testServer{handler: h}
	ts.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		ts.handler(r.Context(), c, ts.conns.Add(1))
	}))
	t.Cleanup(ts.Close)
	return ts
}

func (ts *testServer) wsURL() string { return "ws" + ts.URL[len("http"):] }

func waitFor(t *testing.T, what string, cond func() bool) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		if cond() {
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("timed out waiting for %s", what)
}

func TestConnDeliversMessages(t *testing.T) {
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, _ int64) {
		_ = c.Write(ctx, websocket.MessageText, []byte(`{"hello":1}`))
		<-ctx.Done()
	})

	var mu sync.Mutex
	var got []string
	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		OnMessage: func(raw []byte, _ int64) {
			mu.Lock()
			got = append(got, string(raw))
			mu.Unlock()
		},
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "first message", func() bool {
		mu.Lock()
		defer mu.Unlock()
		return len(got) > 0
	})
	if got[0] != `{"hello":1}` {
		t.Errorf("got %q", got[0])
	}
}

// Venues close connections on a schedule, so redialling is the normal case. A
// client that treats a disconnect as fatal stops working for no reason.
func TestConnRedialsAfterTheServerHangsUp(t *testing.T) {
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, n int64) {
		_ = c.Write(ctx, websocket.MessageText, []byte("frame"))
		c.Close(websocket.StatusNormalClosure, "bye")
	})

	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		Backoff: backoff.Schedule{Start: 5 * time.Millisecond, Max: 10 * time.Millisecond},
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "three connections", func() bool { return ts.conns.Load() >= 3 })
}

// OnConnect is where subscriptions are sent, so it has to run on every reconnect,
// a resubscribe is how the venue is told what we still want. Running it only
// on the first dial produces a socket that is open and silent, which is the
// single most confusing failure mode this package can have.
func TestOnConnectRunsOnEveryReconnect(t *testing.T) {
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, _ int64) {
		_, _, _ = c.Read(ctx) // wait for the subscribe frame
		c.Close(websocket.StatusNormalClosure, "bye")
	})

	var subs atomic.Int64
	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		Backoff: backoff.Schedule{Start: 5 * time.Millisecond, Max: 10 * time.Millisecond},
		OnConnect: func(ctx context.Context, c *Conn) error {
			subs.Add(1)
			return c.Send(ctx, []byte(`{"op":"subscribe"}`))
		},
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "three subscribes", func() bool { return subs.Load() >= 3 })
}

// A feed that quietly resumes after a drop is worse than one that admits the
// hole: the trades that happened while it was away are never redelivered, and
// the caller needs to know to repair from REST.
func TestGapStartsTrueAndReturnsOnDisconnect(t *testing.T) {
	release := make(chan struct{})
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, n int64) {
		_ = c.Write(ctx, websocket.MessageText, []byte("frame"))
		if n == 1 {
			<-release
			c.Close(websocket.StatusNormalClosure, "bye")
			return
		}
		<-ctx.Done()
	})

	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		Backoff: backoff.Schedule{Start: 5 * time.Millisecond, Max: 10 * time.Millisecond},
	})

	if !c.Gap() {
		t.Fatal("a connection that has received nothing must report a gap")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "open", c.Connected)
	c.ClearGap()
	if c.Gap() {
		t.Fatal("ClearGap did not clear")
	}

	close(release)
	waitFor(t, "gap after reconnect", c.Gap)
}

// A silent socket looks exactly like a quiet market, so age is the only
// available distinction.
func TestAgeAndStaleness(t *testing.T) {
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, _ int64) {
		_ = c.Write(ctx, websocket.MessageText, []byte("frame"))
		<-ctx.Done()
	})

	var lastMS atomic.Int64
	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		OnMessage: func(_ []byte, atMS int64) { lastMS.Store(atMS) },
	})

	if c.AgeMS(time.Now().UnixMilli()) < 1<<40 {
		t.Fatal("before any frame, age should be effectively infinite")
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "a frame", func() bool { return lastMS.Load() != 0 })

	now := lastMS.Load()
	if got := c.AgeMS(now); got > 50 {
		t.Errorf("age right after a frame = %dms, want ~0", got)
	}
	if c.IsStale(30_000, now) {
		t.Error("a fresh feed reported stale")
	}
	if !c.IsStale(30_000, now+31_000) {
		t.Error("a feed silent for 31s should report stale")
	}
}

func TestKeepaliveFiresWhileConnected(t *testing.T) {
	var pings atomic.Int64
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, _ int64) {
		for {
			_, raw, err := c.Read(ctx)
			if err != nil {
				return
			}
			if string(raw) == "ping" {
				pings.Add(1)
			}
		}
	})

	c := New(Config{
		Name: "test", URL: ts.wsURL(),
		KeepaliveInterval: 10 * time.Millisecond,
		Keepalive: func(ctx context.Context, c *Conn) error {
			return c.Send(ctx, []byte("ping"))
		},
	})

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	go c.Run(ctx)

	waitFor(t, "three keepalives", func() bool { return pings.Load() >= 3 })
}

func TestSendBeforeConnectedFails(t *testing.T) {
	c := New(Config{Name: "test", URL: "ws://127.0.0.1:1"})
	if err := c.Send(context.Background(), []byte("x")); err == nil {
		t.Fatal("expected an error sending on a closed connection")
	}
}

func TestRunStopsOnContextCancel(t *testing.T) {
	ts := newTestServer(t, func(ctx context.Context, c *websocket.Conn, _ int64) {
		<-ctx.Done()
	})

	c := New(Config{Name: "test", URL: ts.wsURL()})
	ctx, cancel := context.WithCancel(context.Background())

	done := make(chan error, 1)
	go func() { done <- c.Run(ctx) }()

	waitFor(t, "open", c.Connected)
	cancel()

	select {
	case err := <-done:
		if err == nil {
			t.Fatal("Run should return the context error")
		}
	case <-time.After(5 * time.Second):
		t.Fatal("Run did not return after cancel")
	}
	if c.State() != StateClosed {
		t.Errorf("state after cancel = %s, want closed", c.State())
	}
}
