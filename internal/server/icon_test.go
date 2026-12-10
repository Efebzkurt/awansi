package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	"github.com/efebzkurt/awansi/internal/iconstore"
)

// A builder market's logo is Hyperliquid's own, fetched from its app the
// first time and kept on disk after, and never CoinGecko's: CoinGecko's
// "GOLD" or "TSLA" is some token's logo. A market with no picture is a 404,
// which the browser draws as the lettermark, and still never a CoinGecko
// lookup.
func TestADexMarketsIconIsHyperliquidsAndNeverCoinGeckos(t *testing.T) {
	s, h := wired(t)
	gecko := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t.Errorf("CoinGecko was asked for %s", r.URL)
		http.NotFound(w, r)
	}))
	defer gecko.Close()
	s.cg.BaseURL = gecko.URL
	s.icons = iconstore.Dir(t.TempDir())

	var asked atomic.Int32
	app := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		if r.URL.Path == "/coins/xyz:TSLA.svg" {
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte(`<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>`))
			return
		}
		// What the app answers for a market it has no picture for.
		w.Header().Set("Content-Type", "text/html")
		_, _ = w.Write([]byte("<!doctype html>"))
	}))
	defer app.Close()
	s.hlIcons.Base = app.URL

	for i := range 2 {
		rec := dispatch(h, "GET", "/api/coin-icon/TSLA?dex=xyz", anonymous)
		if rec.Code != http.StatusOK {
			t.Fatalf("request %d: xyz TSLA answered %d", i+1, rec.Code)
		}
		if ct := rec.Header().Get("Content-Type"); ct != "image/svg+xml" {
			t.Errorf("request %d: content type %q, want image/svg+xml", i+1, ct)
		}
		if !strings.Contains(rec.Body.String(), "<svg") {
			t.Errorf("request %d: the body is not an SVG", i+1)
		}
		if csp := rec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "default-src 'none'") {
			t.Errorf("request %d: an SVG served on this origin with CSP %q", i+1, csp)
		}
	}
	if n := asked.Load(); n != 1 {
		t.Errorf("the app was asked %d times for TSLA, want once and the disk after", n)
	}

	for _, path := range []string{
		"/api/coin-icon/EBAY?dex=xyz", // listed, and Hyperliquid has no picture for it
		"/api/coin-icon/TSLA?dex=abc", // a builder exchange with no pictures
	} {
		if rec := dispatch(h, "GET", path, anonymous); rec.Code != http.StatusNotFound {
			t.Errorf("%s answered %d, want 404", path, rec.Code)
		}
	}
}
