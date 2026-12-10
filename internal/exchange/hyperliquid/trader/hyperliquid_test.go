package trader

import (
	"context"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// Nothing this terminal signs on Hyperliquid names a builder or a referrer
// when the deployment has no builder of its own.
//
// A referrer is set once and is permanent, and a builder named on an order
// takes a fee from it: both are decisions about somebody's account that are
// theirs to make. ccxt, which signed for this terminal until it was replaced,
// made both by default. The fake here approves anything, which is the worst
// case, an approval that ought to have failed and did not.
func TestHyperliquidOrdersCarryNoBuilder(t *testing.T) {
	f := newFakeHL(t)
	f.onAction = func(a map[string]any) any {
		switch a["type"] {
		case "order":
			return map[string]any{"status": "ok", "response": map[string]any{"type": "order",
				"data": map[string]any{"statuses": []any{map[string]any{"resting": map[string]any{"oid": 77}}}}}}
		default:
			return map[string]any{"status": "ok", "response": map[string]any{"type": "default"}}
		}
	}
	tr := newHLTrader(t)

	_, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.001, Price: 50000,
		ClientOrderID: "0123456789abcdef0123456789abcdef",
	})
	if err != nil {
		t.Fatal(err)
	}
	orders := f.actionsOf("order")
	if len(orders) != 1 {
		t.Fatalf("%d order actions sent, want 1", len(orders))
	}
	if b, ok := orders[0]["builder"]; ok {
		t.Errorf("the order named a builder: %s", dump(b))
	}
	if n := len(f.actionsOf("setReferrer")); n != 0 {
		t.Errorf("%d setReferrer actions were signed on the user's account", n)
	}
	for _, a := range f.actionsOf("approveBuilderFee") {
		t.Errorf("a builder fee approval was signed: %s", dump(a))
	}
}

// The two halves of a credential are checked for shape before anything is
// signed, with a sentence for each way they are usually wrong.
func TestHyperliquidCredentialShapes(t *testing.T) {
	addr := "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01"
	key := "4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318"

	got, err := HyperliquidAddress(secrets.Secret{APIKey: "  " + addr + " "})
	if err != nil || got != strings.ToLower(addr) {
		t.Errorf("address %q, %v", got, err)
	}
	k, err := HyperliquidKey(secrets.Secret{APISecret: key})
	if err != nil || k != "0x"+key {
		t.Errorf("key %q, %v", k, err)
	}
	if _, err := HyperliquidAddress(secrets.Secret{APIKey: "0x" + key}); err == nil || !strings.Contains(err.Error(), "private key") {
		t.Errorf("a key in the address field: %v", err)
	}
	if _, err := HyperliquidKey(secrets.Secret{APISecret: addr}); err == nil || !strings.Contains(err.Error(), "address") {
		t.Errorf("an address in the key field: %v", err)
	}
	if _, err := HyperliquidAddress(secrets.Secret{APIKey: "0x1234"}); err == nil {
		t.Error("a short address passed")
	}
}
