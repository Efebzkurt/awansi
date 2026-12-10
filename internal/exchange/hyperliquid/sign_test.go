package hyperliquid

import (
	"encoding/json"
	"math/big"
	"os"
	"path/filepath"
	"reflect"
	"sync"
	"testing"
)

// The agent key the goldens were signed with. It holds nothing on any chain.
const goldenAgentKey = "0x4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"

// Every signed action in the goldens is signed again, natively, to the same
// signature.
//
// The goldens are what this terminal sent Hyperliquid while it signed through
// ccxt, whose signatures the venue accepted: orders of every shape this
// terminal places, position TP/SL, cancels, modifies and leverage. A change that packs a field differently fails here
// rather than as "API wallet does not exist" from the venue.
func TestSigningMatchesTheGoldens(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__signed_actions.json"))
	if err != nil {
		t.Fatal(err)
	}
	var bodies []struct {
		Action    map[string]any `json:"action"`
		Nonce     int64          `json:"nonce"`
		Signature Signature      `json:"signature"`
	}
	if err := json.Unmarshal(raw, &bodies); err != nil {
		t.Fatal(err)
	}
	if len(bodies) == 0 {
		t.Fatal("no goldens")
	}
	key, err := AgentKey(goldenAgentKey)
	if err != nil {
		t.Fatal(err)
	}
	for i, b := range bodies {
		action := typedAction(t, b.Action)
		got, err := SignAction(key, action, b.Nonce, true)
		if err != nil {
			t.Fatalf("%d: %v", i, err)
		}
		if !sameNumber(got.R, b.Signature.R) || !sameNumber(got.S, b.Signature.S) || got.V != b.Signature.V {
			t.Errorf("%d %v: signed %+v, the venue accepted %+v", i, b.Action["type"], got, b.Signature)
		}
	}
}

// The testnet is told apart by the agent's source, so the same action signs
// differently on it, and a key signing for one is never accepted on the other.
func TestTestnetSignsDifferently(t *testing.T) {
	key, _ := AgentKey(goldenAgentKey)
	a := UpdateLeverageAction{Type: "updateLeverage", Asset: 0, IsCross: true, Leverage: 5}
	main, _ := SignAction(key, a, 1700000000000, true)
	test, _ := SignAction(key, a, 1700000000000, false)
	if main == test {
		t.Error("mainnet and testnet signed the same action identically")
	}
}

// Two actions from one key never share a nonce, however close together.
func TestNoncesAreNeverReused(t *testing.T) {
	var n Nonces
	var mu sync.Mutex
	seen := map[int64]bool{}
	var wg sync.WaitGroup
	for i := 0; i < 64; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			v := n.Next()
			mu.Lock()
			defer mu.Unlock()
			if seen[v] {
				t.Errorf("nonce %d issued twice", v)
			}
			seen[v] = true
		}()
	}
	wg.Wait()
}

func typedAction(t *testing.T, action map[string]any) any {
	t.Helper()
	raw, _ := json.Marshal(action)
	var out any
	switch action["type"] {
	case "order":
		out = &OrderAction{}
	case "cancel":
		out = &CancelAction{}
	case "cancelByCloid":
		out = &CancelByCloidAction{}
	case "batchModify":
		out = &BatchModifyAction{}
	case "updateLeverage":
		out = &UpdateLeverageAction{}
	default:
		t.Fatalf("no type for %v", action["type"])
	}
	if err := json.Unmarshal(raw, out); err != nil {
		t.Fatal(err)
	}
	return reflect.ValueOf(out).Elem().Interface()
}

func sameNumber(a, b string) bool {
	x, ok1 := new(big.Int).SetString(trimHex(a), 16)
	y, ok2 := new(big.Int).SetString(trimHex(b), 16)
	return ok1 && ok2 && x.Cmp(y) == 0
}

func trimHex(s string) string {
	if len(s) > 1 && s[0] == '0' && (s[1] == 'x' || s[1] == 'X') {
		return s[2:]
	}
	return s
}
