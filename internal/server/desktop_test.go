package server

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
)

// Only a web page goes to the browser: https anywhere, http to this machine.
// A file, a script or another program's protocol would be handed on to
// Windows by the browser, so none of them is.
func TestOutsideURLTakesOnlyWebPages(t *testing.T) {
	for raw, ok := range map[string]bool{
		"https://app.hyperliquid.xyz/trade":    true,
		"https://hypurrscan.io/address/0xabc":  true,
		"http://127.0.0.1:8787/":               true,
		"http://localhost:5175/":               true,
		"http://example.com/":                  false,
		"http://10.0.0.1/":                     false,
		"file:///C:/Windows/System32/calc.exe": false,
		"javascript:alert(1)":                  false,
		"ms-settings:privacy":                  false,
		"https://user:pass@example.com/":       false,
		"https:///nohost":                      false,
		"//app.hyperliquid.xyz":                false,
	} {
		if _, err := outsideURL(raw); (err == nil) != ok {
			t.Errorf("%s: err %v, want allowed=%v", raw, err, ok)
		}
	}
}

// The route exists only in the desktop app, in the group of writes, so it
// passes the same-origin check every write does.
func TestOpenOutsideIsADesktopWrite(t *testing.T) {
	has := func(s *Server) bool {
		for _, r := range s.Handler(nil).(*gin.Engine).Routes() {
			if r.Method == http.MethodPost && r.Path == "/api/desktop/open" {
				return true
			}
		}
		return false
	}
	if has(quietServer(t, true)) {
		t.Fatal("the route is there without the desktop app")
	}
	s := quietServer(t, true)
	s.SetOpenURL(func(string) error { return nil })
	if !has(s) {
		t.Fatal("the desktop app's route is missing")
	}
}

// What passes is opened, as given; what does not is refused and never
// reaches the browser.
func TestOpenOutsideOpensOnlyWhatPasses(t *testing.T) {
	var opened []string
	s := quietServer(t, true)
	s.SetOpenURL(func(u string) error { opened = append(opened, u); return nil })
	for body, want := range map[string]int{
		`{"url":"https://app.hyperliquid.xyz/trade"}`: http.StatusNoContent,
		`{"url":"file:///C:/x.exe"}`:                  http.StatusBadRequest,
		`not json`:                                    http.StatusBadRequest,
	} {
		w := httptest.NewRecorder()
		c, _ := gin.CreateTestContext(w)
		c.Request = httptest.NewRequest(http.MethodPost, "/api/desktop/open", strings.NewReader(body))
		s.handleOpenOutside(c)
		c.Writer.WriteHeaderNow()
		if w.Code != want {
			t.Errorf("%s: %d, want %d", body, w.Code, want)
		}
	}
	if len(opened) != 1 || opened[0] != "https://app.hyperliquid.xyz/trade" {
		t.Fatalf("opened %v", opened)
	}
}
