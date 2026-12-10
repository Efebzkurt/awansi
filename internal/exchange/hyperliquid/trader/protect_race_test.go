package trader

import (
	"context"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// restingBook makes the fake keep the orders it was sent, the way the venue
// does: placed ones are listed until cancelled, and cancelling one that is not
// there is refused with the venue's own sentence.
type restingBook struct {
	mu     sync.Mutex
	next   int64
	orders map[int64]map[string]any
}

func withRestingBook(f *fakeHL) *restingBook {
	b := &restingBook{next: 5000, orders: map[int64]map[string]any{}}
	prev := f.onInfo
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] != "frontendOpenOrders" {
			if prev != nil {
				return prev(req)
			}
			return nil, false
		}
		b.mu.Lock()
		defer b.mu.Unlock()
		list := make([]any, 0, len(b.orders))
		for _, o := range b.orders {
			list = append(list, o)
		}
		return list, true
	}
	f.onAction = func(a map[string]any) any {
		// Slow enough that two requests sent together overlap at the venue,
		// as two drags let go of in quick succession do.
		time.Sleep(30 * time.Millisecond)
		b.mu.Lock()
		defer b.mu.Unlock()
		switch a["type"] {
		case "cancel":
			cancels, _ := a["cancels"].([]any)
			statuses := []any{}
			for _, c := range cancels {
				oid := int64(c.(map[string]any)["o"].(float64))
				if _, ok := b.orders[oid]; !ok {
					statuses = append(statuses, map[string]any{
						"error": "Order was never placed, already canceled, or filled. asset=0"})
					continue
				}
				delete(b.orders, oid)
				statuses = append(statuses, "success")
			}
			return map[string]any{"status": "ok", "response": map[string]any{
				"type": "cancel", "data": map[string]any{"statuses": statuses}}}
		case "order":
			orders, _ := a["orders"].([]any)
			statuses := []any{}
			for _, raw := range orders {
				o := raw.(map[string]any)
				b.next++
				trig := o["t"].(map[string]any)["trigger"].(map[string]any)
				kind := "Stop Market"
				if trig["tpsl"] == "tp" {
					kind = "Take Profit Market"
				}
				b.orders[b.next] = map[string]any{
					"coin": "BTC", "side": "A", "limitPx": o["p"], "sz": "0.0", "origSz": "0.0",
					"oid": b.next, "timestamp": time.Now().UnixMilli(),
					"isTrigger": true, "triggerPx": trig["triggerPx"], "isPositionTpsl": true,
					"reduceOnly": true, "orderType": kind, "triggerCondition": "",
				}
				statuses = append(statuses, map[string]any{"resting": map[string]any{"oid": b.next}})
			}
			return map[string]any{"status": "ok", "response": map[string]any{
				"type": "order", "data": map[string]any{"statuses": statuses}}}
		}
		return map[string]any{"status": "err", "response": "not in this fake"}
	}
	return b
}

func (b *restingBook) stops() []string {
	b.mu.Lock()
	defer b.mu.Unlock()
	var out []string
	for oid, o := range b.orders {
		if o["orderType"] == "Stop Market" {
			out = append(out, strconv.FormatInt(oid, 10)+"@"+o["triggerPx"].(string))
		}
	}
	return out
}

// Two stop moves on one market sent together each get done, one after the
// other, and leave one stop behind.
//
// Dragged twice in quick succession on the live account, the second move read
// the stop the first was already withdrawing, tried to withdraw it again, was
// told it was already gone, and answered "the existing sl could not be
// withdrawn, so nothing was changed".
func TestProtectionChangesOnOneMarketTakeTurns(t *testing.T) {
	f := newFakeHL(t)
	withBook(f, "80000", "80010")
	book := withRestingBook(f)
	tr := newHLTrader(t)
	ctx := context.Background()

	if _, err := tr.Protect(ctx, domain.Protection{
		Symbol: "BTCUSDC", Side: domain.Buy, Qty: 0.00014, StopLoss: 79000,
	}); err != nil {
		t.Fatal(err)
	}

	var wg sync.WaitGroup
	errs := make([]error, 2)
	for i, sl := range []float64{79100, 79200} {
		wg.Add(1)
		go func(i int, sl float64) {
			defer wg.Done()
			_, errs[i] = tr.Protect(ctx, domain.Protection{
				Symbol: "BTCUSDC", Side: domain.Buy, Qty: 0.00014, StopLoss: sl,
			})
		}(i, sl)
	}
	wg.Wait()

	for i, err := range errs {
		if err != nil {
			t.Errorf("move %d: %v", i+1, err)
		}
	}
	if got := book.stops(); len(got) != 1 {
		t.Errorf("stops resting %v, want exactly one", got)
	}
}
