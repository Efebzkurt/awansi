package server

import (
	"context"
	"io"
	"net/http"
	"net/http/httptest"
	"strconv"
	"sync/atomic"
	"testing"

	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// The harness these tests share.
//
// What was missing before it: every test in this package called one handler or
// one middleware directly, so nothing ever went through Handler's mux and the
// chain wrapped around it. A route registered with the wrong guard, a write
// one behind `read`, compiled, passed, and shipped.
// These build the real thing and dispatch into it.

// wired is a Server with accounts turned on, as Handler will see it.
//
// Store and Hub stay nil: nothing below the guards is what these
// tests are about, and a handler that runs past them fails on a nil dependency,
// which withRecover turns into a 500. That is the signal for "the guards let
// this through", see notRefused.
func wired(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	s := quietServer(t, true)
	return s, s.Handler(nil)
}

// asUser puts a signed-in user on a request, as withUser would have.
func asUser(r *http.Request, u store.User) *http.Request {
	return r.WithContext(context.WithValue(r.Context(), userKey, u))
}

// caller is how one request presents itself at the door.
type caller struct {
	name   string
	user   *store.User // nil for a signed-out caller
	origin string      // an Origin header, for the cross-origin case
}

var (
	anonymous = caller{name: "signed out"}
	member    = caller{name: "signed in", user: newUser()}
	elsewhere = caller{name: "signed in, from another site",
		user: newUser(), origin: "https://not-the-terminal.example"}
)

func newUser() *store.User {
	u := store.User{ID: uuid.New()}
	return &u
}

// addrSeq gives every request its own client address.
//
// The public rate limiter counts per address and these tests send a few hundred
// requests in a second, which is well past what one address is allowed. Sharing
// one would make the last assertions in a run fail for a reason that has
// nothing to do with what they assert.
var addrSeq atomic.Int64

// dispatch sends one request through the whole handler: mux, chain and all.
//
// The signed-in cases put the user on the context rather than presenting a
// token, which is what withUser would have done with a good one. withUser only
// ever adds a user and never removes one, so a request that arrives carrying
// one passes through it untouched and reaches requireUser exactly as a properly
// authenticated request would.
func dispatch(h http.Handler, method, path string, c caller) *httptest.ResponseRecorder {
	r := localRequest(method, path, nil)
	r.Host = "127.0.0.1:8787"
	r.Header.Set("X-Forwarded-For", "203.0.113."+strconv.FormatInt(addrSeq.Add(1)%250+1, 10))
	if c.origin != "" {
		r.Header.Set("Origin", c.origin)
	} else {
		r.Header.Set("Origin", "http://localhost:5175")
	}
	if c.user != nil {
		r = asUser(r, *c.user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// notRefused is the assertion for a caller the guards should admit.
//
// It cannot be "200": past the guards these handlers reach a nil store and
// panic, and withRecover answers 500. What matters at this level is only that
// the answer is not one of the three refusals, and 429 is called out separately
// because it would mean the rate limiter tripped rather than the guard.
func notRefused(t *testing.T, rec *httptest.ResponseRecorder, what string) {
	t.Helper()
	switch rec.Code {
	case http.StatusUnauthorized, http.StatusForbidden:
		t.Errorf("%s: refused with %d, want admitted", what, rec.Code)
	case http.StatusTooManyRequests:
		t.Errorf("%s: rate limited, which means this test starved itself", what)
	}
}

func wants(t *testing.T, rec *httptest.ResponseRecorder, code int, what string) {
	t.Helper()
	if rec.Code != code {
		t.Errorf("%s: status = %d, want %d (body %s)", what, rec.Code, code, rec.Body.String())
	}
}

// through runs a middleware chain in front of a handler that answers 200, the
// way the engine does, and reports what came back.
//
// The middleware are gin's now, so a test cannot compose them by hand the way
// it composed http.Handler wrappers: aborting is a property of the context
// rather than of returning early, and only a real chain has one. Building a
// two-route engine is both shorter than faking that and closer to what runs.
func through(r *http.Request, mw ...gin.HandlerFunc) *httptest.ResponseRecorder {
	return throughTo(r, func(c *gin.Context) { c.String(http.StatusOK, "ok") }, mw...)
}

// throughTo is through with a handler of the test's own at the end of it.
func throughTo(r *http.Request, h gin.HandlerFunc, mw ...gin.HandlerFunc) *httptest.ResponseRecorder {
	gin.SetMode(gin.TestMode)
	e := gin.New()
	e.Use(mw...)
	e.Any("/*path", h)

	rec := httptest.NewRecorder()
	e.ServeHTTP(rec, r)
	return rec
}

// localRequest is httptest's request, addressed to this machine the way a
// browser on it addresses the terminal. httptest's own default host is
// example.com, which the loopback check refuses before any route is reached.
func localRequest(method, target string, body io.Reader) *http.Request {
	r := httptest.NewRequest(method, target, body)
	r.Host = "127.0.0.1:8787"
	return r
}
