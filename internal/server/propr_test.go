package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

func proprServer(t *testing.T) (*Server, http.Handler) {
	t.Helper()
	s := quietServer(t, true)
	s.EnablePropr()
	return s, s.Handler(nil)
}

// Propr is offered beside Hyperliquid on a daemon that serves it, and not at
// all on one that does not.
func TestProprServedWhenEnabled(t *testing.T) {
	s, _ := proprServer(t)
	u := store.User{ID: uuid.New()}
	if !s.venueAllowed(u, domain.Propr) || !s.venueAllowed(u, domain.Hyperliquid) {
		t.Fatal("a venue was refused on a daemon serving both")
	}
	if got := s.allowedVenues(u); len(got) != 2 {
		t.Fatalf("offered %v", got)
	}

	off := quietServer(t, true)
	if off.venueAllowed(u, domain.Propr) {
		t.Fatal("Propr allowed on a daemon that does not serve it")
	}
	if !off.venueAllowed(u, domain.Hyperliquid) {
		t.Fatal("Hyperliquid must always be served")
	}
}

// Connecting a Propr key on a daemon that does not serve it is refused before
// the key is looked at or stored: a 404 from the gate, or a 400 where the venue
// list never learnt Propr's name.
func TestProprConnectRefusedWhenOff(t *testing.T) {
	s := quietServer(t, true)
	h := s.Handler(nil)
	r := localRequest("POST", "/api/exchanges",
		strings.NewReader(`{"venue":"propr","api_key":"pk_live_x","api_secret":"pk_live_x"}`))
	r.Host = "127.0.0.1:8787"
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r = asUser(r, store.User{ID: uuid.New()})
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusNotFound && rec.Code != http.StatusBadRequest {
		t.Fatalf("answered %d, want 404 or 400", rec.Code)
	}
}

// Propr's routes need the account, as every account route does.
func TestProprRoutesNeedTheAccount(t *testing.T) {
	_, h := proprServer(t)
	for _, rt := range []struct{ method, path string }{
		{"GET", "/api/propr/challenge"},
		{"GET", "/api/portfolio?venue=propr"},
		{"GET", "/api/propr/accounts"},
		{"PUT", "/api/propr/account"},
	} {
		if rec := dispatch(h, rt.method, rt.path, anonymous); rec.Code != http.StatusUnauthorized {
			t.Errorf("%s %s: with no account got %d, want 401", rt.method, rt.path, rec.Code)
		}
	}
}
