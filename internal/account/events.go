package account

import (
	"context"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// Subscribe returns a channel of account events and a function to stop it.
//
// Buffered and dropped-on-full, exactly as feed.Subscribe is: a tab that has
// stopped reading must not be able to stall the stream for that user's other
// tabs. Unlike market data, a dropped account event is a real loss, so the
// buffer is generous and Snapshot exists to recover from it.
func (a *Account) Subscribe(buffer int) (<-chan domain.AccountEvent, func()) {
	if buffer <= 0 {
		buffer = 256
	}
	ch := make(chan domain.AccountEvent, buffer)
	a.subMu.Lock()
	a.subs[ch] = struct{}{}
	a.subMu.Unlock()
	// A reconcile loop waiting for somebody to look starts now.
	select {
	case a.wake <- struct{}{}:
	default:
	}

	var once sync.Once
	return ch, func() {
		once.Do(func() {
			a.subMu.Lock()
			delete(a.subs, ch)
			a.subMu.Unlock()
			close(ch)
		})
	}
}

func (a *Account) publish(e domain.AccountEvent) {
	a.subMu.RLock()
	defer a.subMu.RUnlock()
	for ch := range a.subs {
		select {
		case ch <- e:
		default: // the tab is behind; Snapshot is how it catches up
		}
	}
}

// run drives the repair loop until ctx ends. There is no private stream here:
// the browser holds the account's socket, see domain.AccountSource.
func (a *Account) run(ctx context.Context) {
	// Except on a venue the daemon reads for the browser, see
	// exchange.Streamer.
	if s, ok := a.trader.(exchange.Streamer); ok {
		go s.Stream(ctx, a.handle)
	}
	a.reconcileLoop(ctx)
}

// handle records one exchange event, then tells the tabs.
//
// The order matters. Writing first means a fill survives a browser that was
// closed when it arrived; announcing first would make the socket the record,
// and the socket forgets.
func (a *Account) handle(e domain.AccountEvent) {
	// Not the request context: this must finish even as the account is being
	// torn down, or the last fill before a disconnect is the one that is lost.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(context.Background()), 10*time.Second)
	defer cancel()

	// Before the switch, which returns early in places. The archive only
	// notes a market and an ending here; it never decides anything.
	a.noteStreamed(ctx, e)

	switch e.Kind {
	case domain.AccountOrder:
		if e.Order == nil {
			return
		}
		if err := a.store.ApplyOrderUpdate(ctx, a.key.UserID, *e.Order, nil); err != nil {
			a.log.Warn("recording an order update", "err", err)
		}
		a.mu.Lock()
		key := e.Order.VenueOrderID
		if key == "" {
			key = e.Order.ClientOrderID
		}
		if e.Order.Status.Done() {
			delete(a.orders, key)
		} else if key != "" {
			// The same order under a new venue id: Hyperliquid's modify
			// replaces an order and keeps its client id. Held under the old
			// id too, it goes missing from the next listing, is looked up,
			// and the old id's cancel is written over the replacement's row.
			if c := e.Order.ClientOrderID; c != "" {
				for k, o := range a.orders {
					if k != key && o.ClientOrderID == c {
						delete(a.orders, k)
					}
				}
			}
			a.orders[key] = *e.Order
		}
		a.mu.Unlock()

		// An entry that has filled, all of it or a first part, may be carrying
		// a bracket nobody has placed yet. See protectOnFill.
		if e.Order.Status == domain.StatusFilled || e.Order.FilledQty > 0 {
			a.protectOnFill(ctx, *e.Order)
		}

	case domain.AccountFill:
		if e.Fill == nil {
			return
		}
		fresh, err := a.store.RecordFill(ctx, a.key.UserID, *e.Fill)
		if err != nil {
			a.log.Warn("recording a fill", "err", err)
		}
		// A fill already on file is one the repair refetched. Recording it is
		// idempotent; announcing it again would put a duplicate on screen.
		if !fresh {
			return
		}
		// A fill nobody had on file may be an entry that filled while this
		// daemon was down, carrying a bracket nothing has placed. See
		// protectFromFill, which decides whether this is that.
		a.protectFromFill(ctx, *e.Fill)

	case domain.AccountPosition:
		if e.Position == nil {
			return
		}
		a.mu.Lock()
		if e.Position.Qty == 0 {
			delete(a.positions, e.Position.Symbol)
		} else {
			a.positions[e.Position.Symbol] = *e.Position
		}
		a.mu.Unlock()

	case domain.AccountBalance:
		if e.Balance == nil {
			return
		}
		// Folded into the last reading rather than replacing it, because the
		// socket and the poll do not answer the same questions. See
		// VenueBalance.CarryForward: a stream frame carries what each asset
		// holds and nothing about what is available, and taken wholesale it
		// left the order ticket reading zero for the half minute between a fill
		// and the next reconcile pass.
		a.mu.Lock()
		merged := e.Balance.CarryForward(a.balance)
		a.balance = merged
		a.mu.Unlock()

		// The merged figures are what goes out, not the frame that arrived.
		// Publishing the raw one would have the header drawing a number the
		// snapshot disagrees with, and the ticket sizing against the other.
		e.Balance = &merged

	case domain.AccountState:
		if e.State == nil {
			return
		}
		a.mu.Lock()
		a.state = *e.State
		a.mu.Unlock()
	}

	a.publish(e)
}
