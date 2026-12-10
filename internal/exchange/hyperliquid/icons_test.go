package hyperliquid

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

const tslaSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#e31937"/></svg>`

// appStub answers as Hyperliquid's app does: a picture for the coins it has,
// and its own HTML page with a 200 for every other path.
func appStub(t *testing.T, pictures map[string]string) (*Icons, *atomic.Int32) {
	t.Helper()
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		if body, ok := pictures[r.URL.Path]; ok {
			w.Header().Set("Content-Type", "image/svg+xml")
			_, _ = w.Write([]byte(body))
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		// An app page draws its own inline SVGs, so the body alone is no proof.
		_, _ = w.Write([]byte(`<!doctype html><svg viewBox="0 0 1 1"></svg><title>Hyperliquid</title>`))
	}))
	t.Cleanup(srv.Close)
	ic := NewIcons()
	ic.Base = srv.URL
	return ic, &asked
}

func TestIconsFetchTheAppsPictureForAnXYZMarket(t *testing.T) {
	ic, _ := appStub(t, map[string]string{"/coins/xyz:TSLA.svg": tslaSVG})
	for _, coin := range []string{"TSLA", "xyz:TSLA", "tsla"} {
		b, err := ic.Fetch(context.Background(), XYZ, coin)
		if err != nil {
			t.Fatalf("%s: %v", coin, err)
		}
		if string(b) != tslaSVG {
			t.Errorf("%s: got %q", coin, b)
		}
	}
}

// The app answers a market it has no picture for with its HTML page and a
// 200, which is not a picture, and is not asked again on the next render.
func TestIconsTakeTheAppsHTMLPageAsNoPictureAndRememberIt(t *testing.T) {
	ic, asked := appStub(t, nil)
	now := time.Unix(1_800_000_000, 0)
	ic.now = func() time.Time { return now }

	for range 3 {
		if _, err := ic.Fetch(context.Background(), XYZ, "EBAY"); !errors.Is(err, ErrNoIcon) {
			t.Fatalf("EBAY: %v, want ErrNoIcon", err)
		}
	}
	if n := asked.Load(); n != 1 {
		t.Errorf("the app was asked %d times, want 1", n)
	}
	now = now.Add(missTTL + time.Second)
	_, _ = ic.Fetch(context.Background(), XYZ, "EBAY")
	if n := asked.Load(); n != 2 {
		t.Errorf("after the miss expired the app was asked %d times in all, want 2", n)
	}
}

// A picture is served from the daemon's own origin, so one that could run or
// load anything is not a picture.
func TestIconsRefuseAnSVGThatCouldRunOrLoadAnything(t *testing.T) {
	bad := map[string]string{
		"/coins/xyz:A.svg": `<svg><script>alert(1)</script></svg>`,
		"/coins/xyz:B.svg": `<svg onload="alert(1)"></svg>`,
		"/coins/xyz:C.svg": `<svg><foreignObject><div/></foreignObject></svg>`,
		"/coins/xyz:D.svg": `<svg><image href="https://example.com/x.png"/></svg>`,
		"/coins/xyz:E.svg": `<svg><a href="javascript:alert(1)"/></svg>`,
		"/coins/xyz:F.svg": `not an svg at all`,
		"/coins/xyz:G.svg": `<svg>` + strings.Repeat(" ", maxIconBytes) + `</svg>`,
	}
	ic, _ := appStub(t, bad)
	for _, coin := range []string{"A", "B", "C", "D", "E", "F", "G"} {
		if _, err := ic.Fetch(context.Background(), XYZ, coin); !errors.Is(err, ErrNoIcon) {
			t.Errorf("%s: %v, want ErrNoIcon", coin, err)
		}
	}
}

// The coin goes into a URL and a file name, and only xyz has pictures. None
// of these reach the app.
func TestIconsAskTheAppOnlyForAnXYZCoinOfLettersAndDigits(t *testing.T) {
	ic, asked := appStub(t, nil)
	for _, c := range [][2]string{{"", "TSLA"}, {"abc", "TSLA"}, {XYZ, ""}, {XYZ, "../names"}, {XYZ, "a.b"}, {XYZ, "x/y"}, {XYZ, "TSLA?x=1"}} {
		if _, err := ic.Fetch(context.Background(), c[0], c[1]); !errors.Is(err, ErrNoIcon) {
			t.Errorf("Fetch(%q, %q): %v, want ErrNoIcon", c[0], c[1], err)
		}
	}
	if n := asked.Load(); n != 0 {
		t.Errorf("the app was asked %d times", n)
	}
}

// The app not answering is not "no picture": it is tried again a minute on,
// not six hours on, and not on every render either.
func TestIconsRetryAFailedRequestAfterAMinute(t *testing.T) {
	var asked atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked.Add(1)
		http.Error(w, "busy", http.StatusServiceUnavailable)
	}))
	defer srv.Close()
	ic := NewIcons()
	ic.Base = srv.URL
	now := time.Unix(1_800_000_000, 0)
	ic.now = func() time.Time { return now }

	_, err := ic.Fetch(context.Background(), XYZ, "TSLA")
	if err == nil || errors.Is(err, ErrNoIcon) {
		t.Fatalf("a 503 answered %v, want a request error", err)
	}
	_, _ = ic.Fetch(context.Background(), XYZ, "TSLA")
	if n := asked.Load(); n != 1 {
		t.Errorf("asked %d times within the minute, want 1", n)
	}
	now = now.Add(failTTL + time.Second)
	_, _ = ic.Fetch(context.Background(), XYZ, "TSLA")
	if n := asked.Load(); n != 2 {
		t.Errorf("asked %d times in all after the minute, want 2", n)
	}
}
