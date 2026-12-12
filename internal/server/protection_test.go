package server

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The page has to come back for any path, or signing in, which returns to
// wherever it left from, lands the user on a 404.
func TestStaticFallsBackToTheApp(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "index.html"), []byte("<!doctype html>app"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(filepath.Join(dir, "assets"), 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(dir, "assets", "index-abc123.js"), []byte("//js"), 0o600); err != nil {
		t.Fatal(err)
	}

	h := staticHandler(os.DirFS(dir))

	t.Run("a deep link gets the page", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, localRequest("GET", "/anything/at/all", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if !strings.Contains(rec.Body.String(), "app") {
			t.Fatal("the fallback did not serve index.html")
		}
		if cc := rec.Header().Get("Cache-Control"); cc != "no-cache" {
			t.Fatalf("index Cache-Control = %q, want no-cache", cc)
		}
	})

	t.Run("a hashed asset is immutable", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, localRequest("GET", "/assets/index-abc123.js", nil))
		if rec.Code != http.StatusOK {
			t.Fatalf("status = %d, want 200", rec.Code)
		}
		if cc := rec.Header().Get("Cache-Control"); !strings.Contains(cc, "immutable") {
			t.Fatalf("asset Cache-Control = %q, want it to be immutable", cc)
		}
	})

	t.Run("a walk out of the directory does not escape", func(t *testing.T) {
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, localRequest("GET", "/../../../etc/passwd", nil))
		// Two layers refuse this and either is enough: the path is cleaned to
		// /etc/passwd before it is looked up, and net/http refuses to serve a
		// request whose URL still contains "..". What matters is that nothing
		// outside the build directory reaches the response.
		body := rec.Body.String()
		if strings.Contains(body, "root:") || strings.Contains(body, "passwd") {
			t.Fatalf("a traversal served something from outside the build: %q", body)
		}
	})
}
