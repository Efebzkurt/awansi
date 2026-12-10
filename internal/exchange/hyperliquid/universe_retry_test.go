package hyperliquid

import (
	"context"
	"testing"
	"time"
)

// On 2026-11-29 a sign-in redirect cancelled the request that was reading the
// listing, the builder exchange came back unread, and gold was "not listed"
// for every tab. These are the two halves of why.

// A listing read for everyone is not stopped by the one asker who left.
func TestACancelledAskerDoesNotSpoilTheListing(t *testing.T) {
	m, _ := newFake(t)
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	mk, err := m.coin(ctx, "xyz:tslausdc")
	if err != nil || mk.coin != "xyz:TSLA" {
		t.Fatalf("an asker that had gone left the builder market unlisted: %+v, %v", mk, err)
	}
}

// A listing missing the builder exchange is read again within seconds, not
// held as the truth for the full minute.
func TestABuilderListingMissedIsReadAgainSoon(t *testing.T) {
	m, f := newFake(t)
	f.handlers["perpDexs"] = func(map[string]any) any { return "boom" }
	if _, err := m.coin(context.Background(), "xyz:tslausdc"); err == nil {
		t.Fatal("the builder market resolved with its exchange unread")
	}

	f.mu.Lock()
	delete(f.handlers, "perpDexs")
	f.mu.Unlock()
	m.mu.Lock()
	m.loadedAt = m.loadedAt.Add(-(partialTTL + time.Second))
	m.mu.Unlock()
	if mk, err := m.coin(context.Background(), "xyz:tslausdc"); err != nil || mk.coin != "xyz:TSLA" {
		t.Fatalf("a missed builder listing was still served after %s: %+v, %v", partialTTL, mk, err)
	}

	// A whole listing is still kept for the minute.
	before := f.count("metaAndAssetCtxs")
	m.mu.Lock()
	m.loadedAt = m.loadedAt.Add(-(partialTTL + time.Second))
	m.mu.Unlock()
	if _, err := m.coin(context.Background(), "BTCUSDC"); err != nil {
		t.Fatal(err)
	}
	if got := f.count("metaAndAssetCtxs"); got != before {
		t.Errorf("a complete listing was read again after %s", partialTTL+time.Second)
	}
}
