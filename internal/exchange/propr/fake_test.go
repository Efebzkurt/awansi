package propr

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// fakePropr serves the parts of Propr's API the trader calls, in the shapes
// read off the live API on 2026-11-30.
type fakePropr struct {
	t  *testing.T
	mu sync.Mutex

	positions []wirePosition
	orders    []wireOrder
	trades    []wireTrade
	attempt   wireAttempt
	// attempts, when set, is every active challenge in place of attempt.
	attempts []wireAttempt

	// sent is every order request, in order; cancels every cancelled id.
	sent    []orderRequest
	groups  []string
	cancels []string
	puts    []map[string]any

	// next answers for the next POST to orders, when set.
	refuse *apiError
}

const fakeAcct = "urn:prp-account:TEST"

func newFake(t *testing.T) *fakePropr {
	f := &fakePropr{t: t}
	f.attempt = wireAttempt{
		AttemptID: "urn:prp-challenge-attempt:A", AccountID: fakeAcct, Status: "active",
		CurrentPhaseID: "ap1", StartedAt: "2026-11-30T20:31:11.145Z",
	}
	f.attempt.Phases = append(f.attempt.Phases, struct {
		AttemptPhaseID  string `json:"attemptPhaseId"`
		PhaseID         string `json:"phaseId"`
		StartingBalance string `json:"startingBalance"`
	}{"ap1", "p1", "5000"})
	f.attempt.Account = wireAccount{AccountID: fakeAcct, Type: "paper", Currency: "USDC",
		Balance: "5000", HighWaterMark: "5000", TotalUnrealizedPnl: "0",
		MarginBalance: "5000", AvailableBalance: "5000"}
	f.attempt.Challenge.Slug = "free-trial"
	f.attempt.Challenge.Name = "Free Trial"
	f.attempt.Challenge.InitialBalance = "5000"
	f.attempt.Challenge.Phases = []wirePhaseRules{{PhaseID: "p1", ProfitTargetPercent: "10",
		MaxDailyLossPercent: "3", MaxDrawdownPercent: "6", DrawdownType: "static"}}
	return f
}

func (f *fakePropr) server() *httptest.Server {
	return httptest.NewServer(http.HandlerFunc(f.serve))
}

func (f *fakePropr) serve(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if r.Header.Get("X-API-Key") != "pk_live_test" {
		w.WriteHeader(401)
		_, _ = io.WriteString(w, `{"message":"unauthorized"}`)
		return
	}
	p := r.URL.Path
	out := func(v any) { _ = json.NewEncoder(w).Encode(v) }
	// Propr refuses a page over 100 rows, with nothing but "Bad Request
	// Exception" (probed 2026-12-01).
	if l, _ := strconv.Atoi(r.URL.Query().Get("limit")); l > 100 {
		w.WriteHeader(400)
		out(map[string]any{"message": "Bad Request Exception"})
		return
	}
	switch {
	case p == "/challenge-attempts":
		list := []wireAttempt{f.attempt}
		if f.attempts != nil {
			list = f.attempts
		}
		out(page[wireAttempt]{Data: list})
	case p == "/leverage-limits/effective":
		out(wireLeverageLimits{Defaults: map[string]int{"crypto": 2, "equity": 4},
			Overrides: map[string]int{"BTC": 10}})
	case strings.HasSuffix(p, "/positions"):
		var list []wirePosition
		for _, x := range f.positions {
			if a := r.URL.Query().Get("asset"); a == "" || a == x.Asset {
				list = append(list, x)
			}
		}
		out(page[wirePosition]{Data: list})
	case strings.HasSuffix(p, "/trades"):
		out(page[wireTrade]{Data: f.trades})
	case strings.HasSuffix(p, "/orders") && r.Method == "GET":
		var list []wireOrder
		q := r.URL.Query()
		for _, o := range f.orders {
			if (q.Get("orderId") == "" || q.Get("orderId") == o.OrderID) &&
				(q.Get("status") == "" || q.Get("status") == o.Status) {
				list = append(list, o)
			}
		}
		out(page[wireOrder]{Data: list})
	case strings.HasSuffix(p, "/orders") && r.Method == "POST":
		if f.refuse != nil {
			w.WriteHeader(f.refuse.Status)
			out(map[string]any{"code": f.refuse.Code, "message": f.refuse.Message})
			f.refuse = nil
			return
		}
		var req ordersRequest
		_ = json.NewDecoder(r.Body).Decode(&req)
		f.groups = append(f.groups, req.OrderGroupID)
		var made []wireOrder
		for i, o := range req.Orders {
			f.sent = append(f.sent, o)
			wo := wireOrder{OrderID: "urn:prp-order:" + o.IntentID[:6] + string(rune('a'+i)),
				IntentID: o.IntentID, Asset: o.Asset, Type: o.Type, Side: o.Side,
				PositionSide: o.PositionSide, Status: "open", Quantity: o.Quantity,
				ReduceOnly: o.ReduceOnly, CumulativeQuantity: "0", UpdatedAt: "2026-11-30T20:54:42.731Z"}
			if o.Price != "" {
				px := o.Price
				wo.Price = &px
			}
			if o.TriggerPrice != "" {
				tp := o.TriggerPrice
				wo.TriggerPrice = &tp
			}
			if o.Type == "market" {
				wo.Status, wo.CumulativeQuantity = "filled", o.Quantity
			}
			if o.PositionID != "" {
				id := o.PositionID
				wo.PositionID = &id
			}
			f.orders = append(f.orders, wo)
			made = append(made, wo)
		}
		w.WriteHeader(201)
		out(map[string]any{"data": made})
	case strings.HasSuffix(p, "/cancel"):
		id := strings.TrimSuffix(strings.TrimPrefix(p, "/accounts/"+fakeAcct+"/orders/"), "/cancel")
		for i, o := range f.orders {
			if o.OrderID == id {
				if !o.live() {
					w.WriteHeader(400)
					out(map[string]any{"code": codeStatusInvalid, "message": "order_status_invalid"})
					return
				}
				f.orders[i].Status = "cancelled"
				f.cancels = append(f.cancels, id)
				w.WriteHeader(201)
				out(f.orders[i])
				return
			}
		}
		w.WriteHeader(404)
		out(map[string]any{"message": "not found"})
	case strings.Contains(p, "/margin-config/") && r.Method == "GET":
		out(wireMarginConfig{ConfigID: "urn:prp-margin-config:C", Asset: p[strings.LastIndex(p, "/")+1:],
			MarginMode: "cross", Leverage: "1"})
	case strings.Contains(p, "/margin-config/") && r.Method == "PUT":
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		f.puts = append(f.puts, body)
		out(map[string]any{})
	default:
		f.t.Errorf("fake propr: unexpected %s %s", r.Method, p)
		w.WriteHeader(404)
	}
}

// testTrader is a Trader on the fake, with a fixed market list so no test
// reaches Hyperliquid.
func testTrader(t *testing.T, f *fakePropr) *Trader {
	srv := f.server()
	t.Cleanup(srv.Close)
	tr, err := New(secretsFor("pk_live_test"), slog.New(slog.NewTextHandler(io.Discard, nil)))
	if err != nil {
		t.Fatal(err)
	}
	tr.api = newClient(srv.URL, "pk_live_test")
	btc := domain.Instrument{Symbol: "BTCUSDC", Base: "BTC", Quote: "USDC", Class: "crypto",
		TickSize: 1, StepSize: 0.00001, MinQty: 0.00001, QtyDp: 5, PriceDp: 0, MaxLeverage: 10}
	tsla := domain.Instrument{Symbol: "XYZ:TSLAUSDC", Base: "TSLA", Quote: "USDC", Dex: "xyz",
		Class: "stock", StepSize: 0.001, QtyDp: 3, MaxLeverage: 4}
	tr.insts = map[domain.Symbol]domain.Instrument{btc.Symbol: btc, tsla.Symbol: tsla}
	tr.coins = map[domain.Symbol]string{btc.Symbol: "BTC", tsla.Symbol: "xyz:TSLA"}
	tr.instTime = farFuture
	return tr
}

func longBTC(qty string) wirePosition {
	return wirePosition{PositionID: "urn:prp-position:P", Asset: "BTC", PositionSide: "long",
		Status: "open", Quantity: qty, EntryPrice: "58320", MarkPrice: "58328.5",
		UnrealizedPnl: "0.0085", MarginUsed: "58.32", Leverage: "1", MarginMode: "cross"}
}
