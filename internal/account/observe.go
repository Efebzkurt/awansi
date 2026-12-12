package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// Observe asks the venue where one order stands and records the answer, as
// though the venue had said it on a socket: the ledger row follows it, and an
// entry that has filled gets the bracket it carries.
//
// This is how the daemon hears about an order now that it holds no account
// socket. The browser holds one, and when it sees one of this terminal's
// orders end or fill it says so, see the observed endpoint; package armed asks
// about entries whose price has come near. Either way it is one order and one
// read, two weight on Hyperliquid, never a pass over the whole account. And
// the answer comes from the venue, never from what the browser said: a tab is
// a hint about when to look, not evidence about an account.
func (a *Account) Observe(ctx context.Context, row store.OrderRow) (domain.Order, error) {
	o, err := a.trader.Order(ctx, row.Symbol, row.VenueOrderID, row.ClientOrderID)
	if err != nil {
		return domain.Order{}, err
	}
	if o.Symbol == "" {
		o.Symbol = row.Symbol
	}
	if o.VenueOrderID == "" {
		o.VenueOrderID = row.VenueOrderID
	}
	if o.ClientOrderID == "" {
		o.ClientOrderID = row.ClientOrderID
	}
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: a.key.Venue, Order: &o,
		AtMS: time.Now().UnixMilli()})
	return o, nil
}

// Observe is Account.Observe on the account for k, opened for the length of
// the call when nothing holds it.
func (h *Hub) Observe(ctx context.Context, k Key, row store.OrderRow) (domain.Order, error) {
	acct, release, err := h.Acquire(k)
	if err != nil {
		return domain.Order{}, err
	}
	defer release()
	return acct.Observe(ctx, row)
}

// Settle records an order's end that this daemon brought about itself, a
// cancel it sent, as though the venue had said it on a socket: the ledger row
// follows, the order leaves what this account holds, and the tabs are told.
//
// A cancel at a venue is also reported by the venue, on the browser's socket
// or the next listing, so for most orders this only says it sooner. A Propr
// breakout entry is held by this daemon and never reaches Propr, so nothing
// else ever reports its cancel: without this the stop stayed in this
// account's orders, and on every tab as a line, after "Order Cancelled".
func (a *Account) Settle(o domain.Order) {
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Venue: a.key.Venue, Order: &o,
		AtMS: time.Now().UnixMilli()})
}
