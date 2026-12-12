package server

import (
	"context"
	"net/http/httptest"
	"sync"

	"bytes"
	"log/slog"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// Everything a tab is shown is written by one goroutine, the loop in
// session.run. Work on that goroutine which blocks, the minute recheck's
// database round trip or a private stream being opened, stops the candles, the
// book, the watchlist and the balances for as long as it lasts, and the tab
// cannot tell anybody: the heartbeat is answered by the read loop, so the
// browser keeps seeing frames and keeps calling the connection live.
//
// The daemon has to say it instead, which is what these two cover.

func TestWorkThatHoldsUpTheSessionLoopIsLoggedWithHowLongItHeldIt(t *testing.T) {
	var buf bytes.Buffer
	s := &session{log: slog.New(slog.NewTextHandler(&buf, nil))}

	s.timed("recheck", func() { time.Sleep(loopSlipLimit + 50*time.Millisecond) })

	line := buf.String()
	if line == "" {
		t.Fatal("a loop held up for longer than the limit was not reported at all")
	}
	if !strings.Contains(line, "level=WARN") {
		t.Errorf("the screen stood still, so this is a warning, not %q", line)
	}
	if !strings.Contains(line, "work=recheck") {
		t.Errorf("the line does not name the work that blocked: %q", line)
	}
	if !strings.Contains(line, "took=1.0") {
		t.Errorf("the line does not carry how long it blocked for: %q", line)
	}
}

func TestWorkThatReturnsPromptlyIsNotLogged(t *testing.T) {
	var buf bytes.Buffer
	s := &session{log: slog.New(slog.NewTextHandler(&buf, nil))}

	s.timed("recheck", func() {})

	if buf.Len() > 0 {
		t.Errorf("a recheck that did not hold anything up logged %q", buf.String())
	}
}

// A sink a test can read while a session goroutine is writing to it.
type logSink struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *logSink) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *logSink) text() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

// waitFor gives a session goroutine a moment to write its line.
func (l *logSink) waitFor(t *testing.T, want string) string {
	t.Helper()
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if got := l.text(); strings.Contains(got, want) {
			return got
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("no line carrying %q was logged; the log holds %q", want, l.text())
	return ""
}

// The other half of the picture, and the half the daemon cannot see.
//
// "Stale 41s" in the corner of the terminal has two sources: our own socket
// gone quiet, which the browser measures, or the venue feed's age, which the
// daemon sends. They are different faults with different fixes and they draw
// the same three words, so the browser says which one it saw, and the daemon
// writes it down beside its own account of the same minute.
func TestATabsReportOfWhatItSawIsLogged(t *testing.T) {
	sink := &logSink{}
	s := New(nil, nil, slog.New(slog.NewTextHandler(sink, nil)))
	srv := httptest.NewServer(s.Handler(nil))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatalf("opening the socket: %v", err)
	}
	defer c.CloseNow()

	if err := c.Write(ctx, websocket.MessageText,
		[]byte(`{"t":"note","note":"stale 41s: our socket, quiet 41s"}`)); err != nil {
		t.Fatalf("sending the note: %v", err)
	}

	line := sink.waitFor(t, "a tab reports")
	if !strings.Contains(line, "stale 41s: our socket, quiet 41s") {
		t.Errorf("the line does not carry what the tab said: %q", line)
	}
}

// A note is text from a browser, so it is bounded here rather than trusted to
// be short. One wedged tab must not be able to write a megabyte a second into
// the daemon's log.
func TestATabsReportIsCutToALineBeforeItIsLogged(t *testing.T) {
	sink := &logSink{}
	s := New(nil, nil, slog.New(slog.NewTextHandler(sink, nil)))
	srv := httptest.NewServer(s.Handler(nil))
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatalf("opening the socket: %v", err)
	}
	defer c.CloseNow()

	long := strings.Repeat("x", 4000)
	if err := c.Write(ctx, websocket.MessageText,
		[]byte(`{"t":"note","note":"`+long+`"}`)); err != nil {
		t.Fatalf("sending the note: %v", err)
	}

	line := sink.waitFor(t, "a tab reports")
	if n := strings.Count(line, "x"); n != noteLimit {
		t.Errorf("the logged note carries %d characters, want it cut to %d", n, noteLimit)
	}
}
