package hyperliquid

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// fakeWS is a Hyperliquid websocket that records what it is sent, answers
// subscriptions the way the venue does, and lets a test push frames or hang up.
type fakeWS struct {
	*httptest.Server
	accepted atomic.Int64

	mu   sync.Mutex
	got  []string
	conn *websocket.Conn
}

func newFakeWS(t *testing.T) *fakeWS {
	t.Helper()
	f := &fakeWS{}
	f.Server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		c, err := websocket.Accept(w, r, nil)
		if err != nil {
			return
		}
		defer c.CloseNow()
		f.accepted.Add(1)
		f.mu.Lock()
		f.conn = c
		f.mu.Unlock()
		for {
			_, raw, err := c.Read(r.Context())
			if err != nil {
				return
			}
			f.mu.Lock()
			f.got = append(f.got, string(raw))
			f.mu.Unlock()
			var msg struct {
				Method       string          `json:"method"`
				Subscription json.RawMessage `json:"subscription"`
			}
			if json.Unmarshal(raw, &msg) == nil && msg.Method == "subscribe" {
				ack := `{"channel":"subscriptionResponse","data":{"method":"subscribe","subscription":` + string(msg.Subscription) + `}}`
				_ = c.Write(r.Context(), websocket.MessageText, []byte(ack))
			}
		}
	}))
	t.Cleanup(f.Close)
	return f
}

func (f *fakeWS) url() string { return "ws" + f.URL[len("http"):] }

func (f *fakeWS) push(t *testing.T, frame string) {
	t.Helper()
	f.mu.Lock()
	c := f.conn
	f.mu.Unlock()
	if err := c.Write(context.Background(), websocket.MessageText, []byte(frame)); err != nil {
		t.Fatal(err)
	}
}

func (f *fakeWS) hangUp() {
	f.mu.Lock()
	c := f.conn
	f.mu.Unlock()
	_ = c.CloseNow()
}

// sent counts the frames received with method and a subscription containing
// every one of the fragments.
func (f *fakeWS) sent(method string, fragments ...string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
outer:
	for _, g := range f.got {
		if !strings.Contains(g, `"method":"`+method+`"`) {
			continue
		}
		for _, frag := range fragments {
			if !strings.Contains(g, frag) {
				continue outer
			}
		}
		n++
	}
	return n
}

func eventually(t *testing.T, what string, cond func() bool) {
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

func dialLink(t *testing.T, m *Mux) *link {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	l, err := m.Dial(ctx, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	return l.(*link)
}

func sub(t *testing.T, l *link, s string) {
	t.Helper()
	if err := l.Write(context.Background(), []byte(`{"method":"subscribe","subscription":`+s+`}`)); err != nil {
		t.Fatal(err)
	}
}

// readFrame reads the next frame on a link that is not an acknowledgement.
func readFrame(t *testing.T, l *link) string {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	for {
		raw, err := l.Read(ctx)
		if err != nil {
			t.Fatalf("reading: %v", err)
		}
		if !strings.Contains(string(raw), "subscriptionResponse") {
			return string(raw)
		}
	}
}

// Fifty charts are one connection, not fifty, and two charts on one coin are
// one subscription.
func TestManyLinksShareOneConnection(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)

	var links []*link
	for i := 0; i < 50; i++ {
		l := dialLink(t, m)
		sub(t, l, `{"type":"trades","coin":"BTC"}`)
		links = append(links, l)
	}
	eventually(t, "one subscription on the wire", func() bool {
		return ws.sent("subscribe", `"coin":"BTC"`) == 1
	})
	if n := ws.accepted.Load(); n != 1 {
		t.Errorf("%d connections opened for fifty links, want 1", n)
	}
	if nl, ns, open := m.Stats(); nl != 50 || ns != 1 || !open {
		t.Errorf("links %d subs %d open %v", nl, ns, open)
	}

	// Letting go of all but one leaves it subscribed; the last withdraws it.
	for _, l := range links[1:] {
		l.Close()
	}
	time.Sleep(50 * time.Millisecond)
	if n := ws.sent("unsubscribe"); n != 0 {
		t.Fatalf("unsubscribed while a link still held it (%d frames)", n)
	}
	links[0].Close()
	eventually(t, "the last release to unsubscribe", func() bool {
		return ws.sent("unsubscribe", `"coin":"BTC"`) == 1
	})
}

// A frame reaches the links that asked for its coin and no others, and the
// fast and full books share their route because their frames are identical in
// shape.
func TestFramesAreRoutedByChannelAndCoin(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	btc, eth := dialLink(t, m), dialLink(t, m)
	sub(t, btc, `{"type":"trades","coin":"BTC"}`)
	sub(t, btc, `{"type":"l2Book","coin":"BTC","fast":true}`)
	sub(t, eth, `{"type":"trades","coin":"ETH"}`)
	eventually(t, "three subscriptions", func() bool { return ws.sent("subscribe") == 3 })

	ws.push(t, `{"channel":"trades","data":[{"coin":"ETH","side":"B","px":"1","sz":"1","time":1,"tid":1}]}`)
	ws.push(t, `{"channel":"l2Book","data":{"coin":"BTC","time":1,"levels":[[],[]]}}`)

	if got := readFrame(t, eth); !strings.Contains(got, `"coin":"ETH"`) {
		t.Errorf("ETH link read %s", got)
	}
	if got := readFrame(t, btc); !strings.Contains(got, `"l2Book"`) {
		t.Errorf("BTC link read %s; the ETH trade should never have reached it", got)
	}
}

// Pings are the shared connection's own business; a link's ping goes nowhere.
func TestALinksPingIsNotSent(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	l := dialLink(t, m)
	if err := l.Write(context.Background(), pingFrame); err != nil {
		t.Fatal(err)
	}
	time.Sleep(50 * time.Millisecond)
	if n := ws.sent("ping"); n != 0 {
		t.Errorf("%d pings forwarded from a link", n)
	}
}

// When the connection drops every link fails, and after the redial what is on
// the new connection is what links ask for again, nothing left over.
func TestADropFailsEveryLinkAndForgetsItsSubscriptions(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	a, b := dialLink(t, m), dialLink(t, m)
	sub(t, a, `{"type":"trades","coin":"BTC"}`)
	sub(t, b, `{"type":"bbo","coin":"BTC"}`)
	eventually(t, "two subscriptions", func() bool { return ws.sent("subscribe") == 2 })

	ws.hangUp()
	for _, l := range []*link{a, b} {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		for {
			_, err := l.Read(ctx)
			if errors.Is(err, errDropped) {
				break
			}
			if err != nil && !errors.Is(err, errDropped) {
				cancel()
				t.Fatalf("link ended with %v, want the drop", err)
			}
		}
		cancel()
	}
	if _, ns, _ := m.Stats(); ns != 0 {
		t.Errorf("%d subscriptions remembered across a drop", ns)
	}

	// The redial waits for the connection to come back.
	c := dialLink(t, m)
	sub(t, c, `{"type":"trades","coin":"BTC"}`)
	eventually(t, "the second connection", func() bool { return ws.accepted.Load() == 2 })
	eventually(t, "the resubscribe", func() bool { return ws.sent("subscribe", `"type":"trades"`) == 2 })
	if _, ns, _ := m.Stats(); ns != 1 {
		t.Errorf("%d subscriptions after the redial, want only the one asked for again", ns)
	}
}

// A reader that stops reading is cut off rather than allowed to stall the
// connection every other stream is on.
func TestASlowLinkIsCutOffNotWaitedFor(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	slow, fast := dialLink(t, m), dialLink(t, m)
	sub(t, slow, `{"type":"trades","coin":"BTC"}`)
	sub(t, fast, `{"type":"trades","coin":"ETH"}`)
	eventually(t, "both subscriptions", func() bool { return ws.sent("subscribe") == 2 })

	btc := `{"channel":"trades","data":[{"coin":"BTC","side":"B","px":"1","sz":"1","time":1,"tid":1}]}`
	for i := 0; i < linkBuffer+10; i++ {
		ws.push(t, btc)
	}
	ws.push(t, `{"channel":"trades","data":[{"coin":"ETH","side":"B","px":"1","sz":"1","time":1,"tid":2}]}`)

	if got := readFrame(t, fast); !strings.Contains(got, "ETH") {
		t.Errorf("the other link read %s", got)
	}
	select {
	case <-slow.done:
		if !errors.Is(slow.err, errBehind) {
			t.Errorf("slow link ended with %v", slow.err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("the slow link was never cut off")
	}
	eventually(t, "the slow link's stream withdrawn", func() bool {
		return ws.sent("unsubscribe", `"coin":"BTC"`) == 1
	})
}

// Past the ceiling a new subscription is refused here, before the venue
// refuses it for everybody.
func TestTheSubscriptionCeilingHolds(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	m.maxSubs = 2
	l := dialLink(t, m)
	sub(t, l, `{"type":"trades","coin":"BTC"}`)
	sub(t, l, `{"type":"trades","coin":"ETH"}`)
	err := l.Write(context.Background(), []byte(`{"method":"subscribe","subscription":{"type":"trades","coin":"SOL"}}`))
	if !errors.Is(err, ErrFull) {
		t.Fatalf("a third subscription past a ceiling of two: %v", err)
	}
	// One already on the wire costs nothing and is still allowed.
	other := dialLink(t, m)
	sub(t, other, `{"type":"trades","coin":"BTC"}`)
}

// The venue is told what the links hold, in the order it became true.
//
// One link letting go of the last hold on a stream while another takes the
// first: each decides under the lock, and the two frames used to be sent after
// it, in whichever order the goroutines got there. Subscribe arriving before
// unsubscribe left the venue sending nothing to a link that held the stream,
// a chart or a watchlist row frozen with nothing to say why.
func TestTheWireEndsAsTheLinksHold(t *testing.T) {
	ws := newFakeWS(t)
	m := NewMux(ws.url(), nil)
	a, b := dialLink(t, m), dialLink(t, m)
	const s = `{"type":"trades","coin":"BTC"}`
	subFrame := []byte(`{"method":"subscribe","subscription":` + s + `}`)
	unsubFrame := []byte(`{"method":"unsubscribe","subscription":` + s + `}`)
	ctx := context.Background()

	// The last word the venue heard about BTC trades, once a ping sent after
	// both frames has arrived behind them.
	lastWord := func(pings int) string {
		eventually(t, "the marker ping", func() bool { return ws.sent("ping") >= pings })
		ws.mu.Lock()
		defer ws.mu.Unlock()
		for i := len(ws.got) - 1; i >= 0; i-- {
			g := ws.got[i]
			if !strings.Contains(g, `"coin":"BTC"`) {
				continue
			}
			if strings.Contains(g, `"method":"unsubscribe"`) {
				return "unsubscribe"
			}
			return "subscribe"
		}
		return ""
	}

	for round := 1; round <= 200; round++ {
		if err := a.Write(ctx, subFrame); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		wg.Add(2)
		go func() { defer wg.Done(); _ = a.Write(ctx, unsubFrame) }()
		go func() { defer wg.Done(); _ = b.Write(ctx, subFrame) }()
		wg.Wait()
		if err := m.conn.Send(ctx, pingFrame); err != nil {
			t.Fatal(err)
		}
		if w := lastWord(round); w != "subscribe" {
			t.Fatalf("round %d: b holds BTC trades and the venue last heard %q", round, w)
		}
		if err := b.Write(ctx, unsubFrame); err != nil {
			t.Fatal(err)
		}
	}
}
