package server

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func quietServer(t *testing.T, withAuth bool) *Server {
	t.Helper()
	s := New(nil, nil, slog.New(slog.NewTextHandler(io.Discard, nil)))
	if withAuth {
		s.auth = &Auth{
			Origins: []string{"http://localhost:5175", "http://127.0.0.1:8787"},
		}
	}
	return s
}

func TestRequireUserRefusesAnonymous(t *testing.T) {
	s := quietServer(t, true)
	rec := through(localRequest("GET", "/api/x", nil), s.requireUser)
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status = %d, want 401", rec.Code)
	}
}

func TestRequireUserAdmitsSignedIn(t *testing.T) {
	s := quietServer(t, true)
	r := localRequest("GET", "/api/x", nil)
	r = r.WithContext(context.WithValue(r.Context(), userKey, store.User{ID: uuid.New()}))

	rec := through(r, s.requireUser)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200", rec.Code)
	}
}

// With no sign-in, a write is the owner's only if it comes from the
// terminal's own pages. A page on another site that sends one is refused.
func TestRequireSameOrigin(t *testing.T) {
	s := quietServer(t, true)

	newPost := func() *http.Request {
		r := localRequest("POST", "/api/orders", strings.NewReader("{}"))
		r.Header.Set("Origin", "http://localhost:5175")
		return r
	}

	t.Run("same origin passes", func(t *testing.T) {
		r := newPost()
		rec := through(r, s.requireSameOrigin)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
	})

	t.Run("foreign origin", func(t *testing.T) {
		r := newPost()
		r.Header.Set("Origin", "https://evil.example")
		rec := through(r, s.requireSameOrigin)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", rec.Code)
		}
	})

	// Another program serving a page on this machine is same-site to the
	// terminal, and still not the terminal.
	t.Run("another local port", func(t *testing.T) {
		r := newPost()
		r.Header.Set("Origin", "http://localhost:3000")
		rec := through(r, s.requireSameOrigin)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", rec.Code)
		}
	})

	t.Run("cross-site fetch metadata", func(t *testing.T) {
		r := newPost()
		r.Header.Del("Origin")
		r.Header.Set("Sec-Fetch-Site", "cross-site")
		rec := through(r, s.requireSameOrigin)
		if rec.Code != http.StatusForbidden {
			t.Fatalf("status = %d, want 403", rec.Code)
		}
	})

	// Reads are not state changes, and gating them would break every plain
	// navigation to the page.
	t.Run("get passes", func(t *testing.T) {
		rec := through(localRequest("GET", "/api/me", nil), s.requireSameOrigin)
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
	})
}

func TestOriginAllowed(t *testing.T) {
	s := quietServer(t, true)
	if !s.originAllowed("http://localhost:5175") {
		t.Error("the configured origin was refused")
	}
	// Case-insensitive: schemes and hosts are, and a browser may vary them.
	if !s.originAllowed("HTTP://LocalHost:5175") {
		t.Error("the configured origin was refused on case")
	}
	for _, bad := range []string{
		"https://evil.example",
		"http://localhost:5175.evil.com",
		"https://localhost:5175",
		"http://localhost:3000",
		"",
	} {
		if s.originAllowed(bad) {
			t.Errorf("origin %q was allowed", bad)
		}
	}
}

// Without an account the daemon serves market data only, which has nothing to
// protect, so the checks stand down.
func TestNoAuthLeavesEverythingOpen(t *testing.T) {
	s := quietServer(t, false)
	if !s.originAllowed("https://anything.example") {
		t.Error("origin check ran with no accounts configured")
	}
	rec := through(localRequest("POST", "/api/x", strings.NewReader("{}")), s.requireSameOrigin)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 with no accounts", rec.Code)
	}
}

func TestSecurityHeaders(t *testing.T) {
	s := quietServer(t, true)
	rec := through(localRequest("GET", "/", nil), s.withSecurityHeaders)

	h := rec.Header()
	if h.Get("X-Content-Type-Options") != "nosniff" {
		t.Error("missing nosniff")
	}
	if !strings.Contains(h.Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Error("CSP does not forbid framing; a clickjacked terminal can be traded through")
	}
}

// The page loads no script but its own: no analytics, no sign-in provider,
// nothing inline. A terminal that trades must not run code from anywhere else.
func TestCSPRunsOnlyItsOwnScript(t *testing.T) {
	for _, accounts := range []bool{true, false} {
		csp := buildCSP(accounts)
		if got := directive(csp, "script-src"); got != "script-src 'self'" {
			t.Errorf("accounts=%v: %q", accounts, got)
		}
		if f := directive(csp, "frame-src"); f != "" {
			t.Errorf("accounts=%v: frames allowed: %q", accounts, f)
		}
	}
}

// DNS rebinding: a hostile name made to resolve to 127.0.0.1 reaches the
// daemon as the page's own origin, which the origin checks cannot tell from
// the terminal (the websocket library accepts an Origin whose host is the
// Host header). The Host header still carries the hostile name, and that is
// what refuses it. Regression test for the hole local mode opened when the
// sign-in went: proven red with withLocalHost taken out of the chain.
func TestLocalHostRefusesRebinding(t *testing.T) {
	s := quietServer(t, true)
	h := s.Handler(nil)
	for _, tc := range []struct {
		host string
		ok   bool
	}{
		{"127.0.0.1:8787", true},
		{"localhost:8787", true},
		{"LOCALHOST:5175", true},
		{"[::1]:8787", true},
		{"evil.example:8787", false},
		{"127.0.0.1.nip.io:8787", false},
		{"192.168.1.20:8787", false},
		{"", false},
	} {
		r := localRequest("GET", "/api/health", nil)
		r.Host = tc.host
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, r)
		if tc.ok && rec.Code == http.StatusForbidden {
			t.Errorf("Host %q was refused", tc.host)
		}
		if !tc.ok && rec.Code != http.StatusForbidden {
			t.Errorf("Host %q answered %d, want 403", tc.host, rec.Code)
		}
	}
}

// The tab reads its account from Hyperliquid itself. A policy without its
// hosts blocks the socket silently: the terminal connects, and the header
// never shows a balance.
func TestCSPAllowsTheAccountToBeReadFromHyperliquid(t *testing.T) {
	connect := directive(buildCSP(true), "connect-src")
	for _, want := range []string{"https://api.hyperliquid.xyz", "wss://api.hyperliquid.xyz",
		"https://api.hyperliquid-testnet.xyz", "wss://api.hyperliquid-testnet.xyz"} {
		if !strings.Contains(connect, want) {
			t.Errorf("connect-src %q is missing %s", connect, want)
		}
	}
}

// directive is one directive's value out of a policy, or "" where it is absent.
func directive(csp, name string) string {
	for _, d := range strings.Split(csp, ";") {
		d = strings.TrimSpace(d)
		if strings.HasPrefix(d, name+" ") {
			return d
		}
	}
	return ""
}

// A panic in one handler must not take down a daemon holding live sockets for
// every other tab.
func TestRecoverAnswers500(t *testing.T) {
	s := quietServer(t, false)
	boom := func(*gin.Context) { panic("boom") }

	rec := throughTo(localRequest("GET", "/", nil), boom, s.withRecover)
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
}

// Trading requires an account, at every layer that could be reached alone.
//
// Three independent gates, because each covers a different way in: the route's
// middleware, the handler's own check, and whether a caller counts as somebody
// who can trade at all. Any one of them alone would be enough on a good day;
// the point is that no single omission opens the path.
func TestAnonymousCannotTrade(t *testing.T) {
	s := quietServer(t, true)

	t.Run("the order route refuses", func(t *testing.T) {
		r := localRequest("POST", "/api/orders", strings.NewReader("{}"))
		rec := through(r, s.requireUser, s.requireSameOrigin)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})

	t.Run("the handler refuses on its own", func(t *testing.T) {
		// Reached directly, with the middleware bypassed entirely.
		r := localRequest("POST", "/api/orders", strings.NewReader("{}"))
		rec := throughTo(r, s.handlePlaceOrder)
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("status = %d, want 401", rec.Code)
		}
	})
}
