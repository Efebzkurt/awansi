package hyperliquid

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

// The shape Hyperliquid answers a portfolio request with, trimmed: a list of
// [window, series] pairs, the perp-only copies among them.
const portfolioReply = `[
 ["day", {"accountValueHistory": [[1000, "5.40"], [2000, "5.36"]], "pnlHistory": [[1000, "0.0"], [2000, "-0.04"]], "vlm": "0.0"}],
 ["week", {"accountValueHistory": [[1000, "5.40"]], "pnlHistory": [[1000, "0.12"]], "vlm": "0.0"}],
 ["month", {"accountValueHistory": [], "pnlHistory": [], "vlm": "0.0"}],
 ["allTime", {"accountValueHistory": [[1000, "5.40"]], "pnlHistory": [[1000, "-0.04"]], "vlm": "0.0"}],
 ["perpDay", {"accountValueHistory": [[1000, "9.99"]], "pnlHistory": [[1000, "9.99"]], "vlm": "0.0"}]
]`

func TestPortfolioPassesOnTheFourWindowsAsTheyCame(t *testing.T) {
	var asked map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(raw, &asked)
		_, _ = rw.Write([]byte(portfolioReply))
	}))
	defer srv.Close()
	m := &Market{base: srv.URL, http: srv.Client()}

	got, err := m.Portfolio(context.Background(), "0xuser")
	if err != nil {
		t.Fatal(err)
	}
	if asked["type"] != "portfolio" || asked["user"] != "0xuser" {
		t.Errorf("asked %v", asked)
	}
	if len(got) != 4 {
		t.Fatalf("got %d windows, want day, week, month and all: %v", len(got), got)
	}
	day := got["day"]
	if len(day.PnL) != 2 || day.PnL[1].MS != 2000 || day.PnL[1].Amount != "-0.04" {
		t.Errorf("day pnl = %+v", day.PnL)
	}
	if got["all"].PnL[0].Amount != "-0.04" {
		t.Errorf("all time is read from allTime: %+v", got["all"])
	}

	// Passed on in the pair shape it arrived in, amounts still strings.
	b, _ := json.Marshal(got["day"])
	if string(b) != `{"value":[[1000,"5.40"],[2000,"5.36"]],"pnl":[[1000,"0.0"],[2000,"-0.04"]]}` {
		t.Errorf("marshalled as %s", b)
	}
}
