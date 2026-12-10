package server

import (
	"context"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
)

// The upgrade still happens through gin's writer.
//
// This is the part of the port with the most to go wrong and the least to
// notice it. A websocket upgrade needs the connection hijacked out from under
// the HTTP server, and any wrapper around the ResponseWriter that does not
// forward Hijack breaks it, which is why the old middleware carried a
// statusRecorder with Hijack, Flush and Unwrap spelled out by hand. That type
// is gone: gin's own ResponseWriter implements http.Hijacker, so the upgrade
// goes through it.
//
// "Goes through it" is worth proving rather than assuming, so this opens a real
// socket against a real listener and reads the first frame off it. A recorder
// cannot be hijacked, so this is the one test here that needs a server.
func TestATabCanStillOpenItsSocket(t *testing.T) {
	s, h := wired(t)
	s.SetVersion("test")

	srv := httptest.NewServer(h)
	defer srv.Close()

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	c, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(srv.URL, "http")+"/ws", nil)
	if err != nil {
		t.Fatalf("the upgrade failed, so no tab can open a socket: %v", err)
	}
	defer c.CloseNow()

	// The hello frame, which is the first thing a session sends and the proof
	// the connection is a working websocket rather than a successful handshake.
	_, raw, err := c.Read(ctx)
	if err != nil {
		t.Fatalf("reading the first frame: %v", err)
	}
	var env map[string]any
	if err := json.Unmarshal(raw, &env); err != nil {
		t.Fatalf("the first frame is not JSON: %q", raw)
	}
	if env["t"] != "hello" {
		t.Errorf("the first frame is %s, want the hello", raw)
	}
	if env["version"] != "test" {
		t.Errorf("the hello does not carry the build: %s", raw)
	}
}
