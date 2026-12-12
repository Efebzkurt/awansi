package daemon

import (
	"context"
	"io"
	"log/slog"
	"net"
	"slices"
	"strings"
	"testing"
)

// The terminal is refused anywhere but loopback, in both modes.
//
// This is the test that matters most in this package: there is no sign-in in
// front of the order routes, so the bind is what keeps another machine from
// trading with the owner's account.
func TestValidateBind(t *testing.T) {
	for _, tc := range []struct {
		name string
		bind string
		auth string
		ok   bool
	}{
		{"loopback with the account", "127.0.0.1:8787", AuthLocal, true},
		{"localhost by name", "localhost:8787", AuthLocal, true},
		{"ipv6 loopback", "[::1]:8787", AuthLocal, true},
		{"market data only, loopback", "127.0.0.1:8787", AuthNone, true},
		{"never every interface", ":8787", AuthLocal, false},
		{"never every interface, spelled out", "0.0.0.0:8787", AuthLocal, false},
		{"never a routable address", "192.0.2.10:8787", AuthLocal, false},
		{"not even with market data only", "0.0.0.0:8787", AuthNone, false},
		{"a bind it cannot parse is not a bind it trusts", "127.0.0.1", AuthLocal, false},
		{"a mode it does not know is refused, not guessed", "127.0.0.1:8787", "loacl", false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			err := validateBind(tc.bind, tc.auth)
			if tc.ok && err != nil {
				t.Fatalf("validateBind(%q, %q) = %v, want nil", tc.bind, tc.auth, err)
			}
			if !tc.ok && err == nil {
				t.Fatalf("validateBind(%q, %q) allowed it", tc.bind, tc.auth)
			}
		})
	}
}

// The origins allowed to trade are this daemon's own and the dev server's,
// exactly, plus any loopback origin asked for; a site elsewhere is refused at
// startup rather than quietly allowed.
func TestLocalOrigins(t *testing.T) {
	got, err := localOrigins("127.0.0.1:8787", "")
	if err != nil {
		t.Fatal(err)
	}
	want := []string{
		"http://localhost:8787", "http://127.0.0.1:8787",
		"http://localhost:5175", "http://127.0.0.1:5175",
	}
	if !slices.Equal(got, want) {
		t.Fatalf("origins %v, want %v", got, want)
	}

	got, err = localOrigins("127.0.0.1:9000", "http://localhost:3000/")
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Contains(got, "http://localhost:3000") || !slices.Contains(got, "http://127.0.0.1:9000") {
		t.Fatalf("origins %v", got)
	}

	for _, bad := range []string{"https://example.com", "http://localhost:3000/app", "ftp://localhost"} {
		if _, err := localOrigins("127.0.0.1:8787", bad); err == nil {
			t.Errorf("--origin %q was accepted", bad)
		}
	}
}

// A second terminal on a port already in use is refused before it dials a
// feed or opens the database, and says which port.
func TestRunRefusesATakenPort(t *testing.T) {
	held, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer held.Close()

	ready := false
	err = Run(context.Background(), Config{
		Bind:  held.Addr().String(),
		Auth:  AuthLocal,
		Log:   slog.New(slog.NewTextHandler(io.Discard, nil)),
		Ready: func(string) { ready = true },
	})
	if err == nil || !strings.Contains(err.Error(), held.Addr().String()) {
		t.Fatalf("Run on a taken port = %v, want an error naming %s", err, held.Addr())
	}
	if ready {
		t.Fatal("Ready was called for a terminal that never listened")
	}
}
