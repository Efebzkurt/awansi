package trader

import (
	"context"
	"testing"
)

// One read of the listing serves every trader on the same host. A trader is
// built for every account the daemon opens, and each used to buy the same
// public list again on one server IP.
func TestTradersOnOneHostShareOneListing(t *testing.T) {
	f := newFakeHL(t)
	ctx := context.Background()
	for i := 0; i < 3; i++ {
		tr := newHLTrader(t)
		if err := tr.Warm(ctx); err != nil {
			t.Fatal(err)
		}
		if _, err := tr.resolve(ctx, "BTCUSDC"); err != nil {
			t.Fatalf("trader %d cannot resolve BTC: %v", i, err)
		}
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, req := range f.info {
		if req["type"] == "metaAndAssetCtxs" && req["dex"] == nil {
			n++
		}
	}
	if n != 1 {
		t.Errorf("three traders read the main listing %d times, want 1", n)
	}
}
