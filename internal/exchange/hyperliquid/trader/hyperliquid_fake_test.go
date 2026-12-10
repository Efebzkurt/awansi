package trader

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// A Hyperliquid agent key and wallet for tests. Neither holds anything on any
// chain; the key is a fixed test vector and the address is not its own.
const (
	testHLAddress = "0x1111111111111111111111111111111111111111"
	testHLKey     = "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"
)

// fakeHL is Hyperliquid's REST API as far as these tests need it: the listing
// from a capture, and /exchange answered by a handler that sees each action.
type fakeHL struct {
	mu      sync.Mutex
	actions []map[string]any
	// nonces is every signed request's nonce, in arrival order.
	nonces []float64
	// bodies is every signed request whole, signature included.
	bodies []map[string]any
	info   []map[string]any
	// onAction answers one signed action. Nil answers every order as resting.
	onAction func(action map[string]any) any
	// onInfo answers an info request this fake does not know. Nil is a 500.
	onInfo func(req map[string]any) (any, bool)
}

func newFakeHL(t *testing.T) *fakeHL {
	t.Helper()
	listing, err := os.ReadFile(filepath.Join("..", "..", "testdata", "hyperliquid__metaAndAssetCtxs.json"))
	if err != nil {
		t.Skipf("listing not captured: %v", err)
	}
	xyzListing, _ := os.ReadFile(filepath.Join("..", "..", "testdata", "hyperliquid__metaAndAssetCtxs_xyz.json"))
	dexes, _ := os.ReadFile(filepath.Join("..", "..", "testdata", "hyperliquid__perpDexs.json"))
	f := &fakeHL{}
	oid := int64(1000)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var req map[string]any
		_ = json.Unmarshal(body, &req)
		switch r.URL.Path {
		case "/info":
			f.mu.Lock()
			f.info = append(f.info, req)
			on := f.onInfo
			f.mu.Unlock()
			switch req["type"] {
			case "metaAndAssetCtxs":
				if req["dex"] == hyperliquid.XYZ {
					_, _ = w.Write(xyzListing)
					return
				}
				_, _ = w.Write(listing)
				return
			case "perpDexs":
				_, _ = w.Write(dexes)
				return
			case "exchangeStatus":
				_ = json.NewEncoder(w).Encode(map[string]any{"time": time.Now().UnixMilli()})
				return
			}
			if on != nil {
				if out, ok := on(req); ok {
					_ = json.NewEncoder(w).Encode(out)
					return
				}
			}
			w.WriteHeader(http.StatusInternalServerError)
			_, _ = w.Write([]byte("null"))
		case "/exchange":
			action, _ := req["action"].(map[string]any)
			f.mu.Lock()
			f.actions = append(f.actions, action)
			f.bodies = append(f.bodies, req)
			if n, ok := req["nonce"].(float64); ok {
				f.nonces = append(f.nonces, n)
			}
			on := f.onAction
			f.mu.Unlock()
			if on != nil {
				_ = json.NewEncoder(w).Encode(on(action))
				return
			}
			if action["type"] != "order" {
				_ = json.NewEncoder(w).Encode(map[string]any{"status": "err", "response": "not in this fake"})
				return
			}
			orders, _ := action["orders"].([]any)
			statuses := make([]any, 0, len(orders))
			for range orders {
				oid++
				statuses = append(statuses, map[string]any{"resting": map[string]any{"oid": oid}})
			}
			_ = json.NewEncoder(w).Encode(map[string]any{"status": "ok", "response": map[string]any{
				"type": "order", "data": map[string]any{"statuses": statuses},
			}})
		default:
			http.NotFound(w, r)
		}
	}))
	t.Cleanup(srv.Close)

	was := hyperliquidAPI
	hyperliquidAPI = srv.URL
	t.Cleanup(func() { hyperliquidAPI = was })
	return f
}

// actionsOf is every signed action of one type the fake was sent.
func (f *fakeHL) actionsOf(typ string) []map[string]any {
	f.mu.Lock()
	defer f.mu.Unlock()
	var out []map[string]any
	for _, a := range f.actions {
		if a["type"] == typ {
			out = append(out, a)
		}
	}
	return out
}

func newHLTrader(t *testing.T) *Trader {
	t.Helper()
	tr, err := New(domain.Hyperliquid, secrets.Secret{APIKey: testHLAddress, APISecret: testHLKey}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tr.Close() })
	return tr
}

func dump(v any) string {
	b, _ := json.Marshal(v)
	return fmt.Sprintf("%s", b)
}

// TestMain gives the package's tests a Hyperliquid budget that never runs dry.
// The real one is real time against a real allowance, and these tests spend
// thousands of weight against fakes.
func TestMain(m *testing.M) {
	hyperliquid.Budget = hyperliquid.NewBucket(1e12, 1e12)
	os.Exit(m.Run())
}
