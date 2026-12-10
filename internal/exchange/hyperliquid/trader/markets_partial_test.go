package trader

import (
	"context"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The trading side's listing has the two faults the market side had: one
// caller's cancellation stopped the read for every trader, and a listing
// missing a builder exchange was kept for ten minutes, refusing every order
// on it as unlisted.

func TestAnOrderThatWasAbandonedDoesNotStopTheListingRead(t *testing.T) {
	c := &marketCache{entries: map[string]*marketEntry{}}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	cancel()
	var sawErr error
	var sawDeadline bool
	_, err := c.get(ctx, "h", func(rctx context.Context) (map[domain.Symbol]market, bool, error) {
		sawErr = rctx.Err()
		_, sawDeadline = rctx.Deadline()
		return map[domain.Symbol]market{"BTCUSDC": {}}, false, nil
	})
	if err != nil || sawErr != nil {
		t.Fatalf("the read ran on the asker's cancelled context: %v, %v", err, sawErr)
	}
	if !sawDeadline {
		t.Error("the asker's deadline was dropped along with its cancellation")
	}
}

func TestAListingMissingABuilderExchangeIsReadAgainSoon(t *testing.T) {
	c := &marketCache{entries: map[string]*marketEntry{}}
	reads := 0
	partial := true
	read := func(context.Context) (map[domain.Symbol]market, bool, error) {
		reads++
		return map[domain.Symbol]market{"BTCUSDC": {}}, partial, nil
	}
	age := func(d time.Duration) {
		e := c.entries["h"]
		e.mu.Lock()
		e.at = e.at.Add(-d)
		e.mu.Unlock()
	}

	if _, err := c.get(context.Background(), "h", read); err != nil {
		t.Fatal(err)
	}
	age(partialMarketsTTL + time.Second)
	partial = false
	if _, err := c.get(context.Background(), "h", read); err != nil {
		t.Fatal(err)
	}
	if reads != 2 {
		t.Fatalf("a partial listing was held past %s: %d reads", partialMarketsTTL, reads)
	}
	age(time.Minute)
	if _, err := c.get(context.Background(), "h", read); err != nil {
		t.Fatal(err)
	}
	if reads != 2 {
		t.Errorf("a complete listing was read again within %s", sharedMarketsTTL)
	}
}
