package trading

import (
	"context"
	"errors"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// What the order path needs, named for what it needs rather than for what
// provides it.
//
// Until these existed there was no way to ask this package a question about an
// order without a Postgres, a Supabase project and a live exchange key, because
// every collaborator was a concrete pointer reached through Auth. That is why
// orders.go, a thousand lines, every one of them on the path an order takes
// to a venue, had tests for four pure helpers and none for any handler.
//
// They are deliberately narrow. Each lists the methods the handlers actually
// call and nothing else, so they read as a statement of what the order path
// wants rather than as a copy of account.Account and exchange.Trader with the interface keyword
// in front. The real types satisfy them as they are.

// Account is one user's live connection to one venue.
type Account interface {
	// Trader is everything signed that the order path uses: this package's
	// narrow Trader rather than the whole exchange.Trader, so a test stands
	// in a dozen methods rather than forty. That is the whole reason
	// liveAccount below has to exist.
	Trader() Trader
	// Snapshot is the last-known balance, positions, resting orders and stream
	// state. Every order is sized against it.
	Snapshot() account.Snapshot
	// Fresh is the account read for a decision: the stream's snapshot while a
	// tab keeps it current, otherwise its balance and positions read now.
	Fresh(ctx context.Context, maxAge time.Duration) (account.Snapshot, error)
	// ProtectEntry places the bracket a filled entry carries, once across every
	// way its fill is noticed.
	ProtectEntry(ctx context.Context, row store.OrderRow)
	// Observe asks the venue where one order stands and records it, see
	// account.Observe.
	Observe(ctx context.Context, row store.OrderRow) (domain.Order, error)
	// Settle records an order this daemon ended itself, a cancel it sent, as
	// the venue would have: the ledger, the account's orders and the tabs.
	// See account.Settle.
	Settle(o domain.Order)
	// Touch says the account is about to change and somebody is watching, so
	// the reconciler should look sooner than its idle interval.
	Touch()
	// LeverageLimits is the venue's own per-symbol ceiling, cached on the
	// account. nil when the venue could not be asked.
	LeverageLimits(ctx context.Context) map[domain.Symbol]int
	// LeverageTiers is the whole ladder behind that ceiling: how big a position
	// may be at each multiplier. Same cache, same nil.
	LeverageTiers(ctx context.Context) map[domain.Symbol][]domain.LeverageTier
	// MarginTypes is how each market is margined, cached the same way and nil
	// on the same terms. NoteMarginType records a change made here, so the
	// control stops showing the old word the instant the venue accepts it.
	MarginTypes(ctx context.Context) map[domain.Symbol]string
	NoteMarginType(sym domain.Symbol, mode string)
	// Leverages is each market's leverage as the venue has it set, from the
	// same cached reading as the margin types. NoteLeverage is NoteMarginType
	// for it.
	Leverages(ctx context.Context) map[domain.Symbol]int
	NoteLeverage(sym domain.Symbol, lev int)
	// MarketSetting is one market's mode and leverage, read from the venue when
	// the cached reading has nothing for it, which is any market with nothing
	// open. Once read it is in what the two above answer.
	MarketSetting(ctx context.Context, sym domain.Symbol) (domain.MarketSetting, error)
}

// Trader is the signed half of one venue: everything that reaches an exchange.
type Trader interface {
	Markets(ctx context.Context) (map[domain.Symbol]domain.Instrument, error)
	Positions(ctx context.Context) ([]domain.Position, error)
	Place(ctx context.Context, req domain.PlaceOrder) (domain.Order, []domain.Order, error)
	Cancel(ctx context.Context, sym domain.Symbol, venueOrderID string, trigger bool) (domain.Order, error)
	OpenOrdersFor(ctx context.Context, sym domain.Symbol) ([]domain.Order, error)
	Order(ctx context.Context, sym domain.Symbol, venueOrderID, clientOrderID string) (domain.Order, error)
	Protect(ctx context.Context, p domain.Protection) ([]domain.Order, error)
	AmendOrder(ctx context.Context, a domain.OrderAmend) (domain.Order, error)
	AmendProtection(ctx context.Context, a domain.BracketAmend) ([]domain.Order, error)

	// The venue settings this terminal writes that are not orders, per
	// market, beside leverage in the ticket.
	SetMarginType(ctx context.Context, sym domain.Symbol, mode string) error
	// SetLeverage is per market too.
	SetLeverage(ctx context.Context, sym domain.Symbol, lev int) error

	// AdjustMargin moves margin into or out of one isolated position. Signed:
	// positive adds, negative takes off. Not a setting like the three above,
	// and not an order either, it moves money behind a position that is
	// already open, and with it the liquidation price.
	AdjustMargin(ctx context.Context, sym domain.Symbol, delta float64) error

	// MarginTypes is how every market is margined right now. An empty map is a
	// real answer.
	MarginTypes(ctx context.Context) (map[domain.Symbol]string, error)
}

// liveAccount is the real account, widened by one method.
//
// Go has no covariant returns: *account.Account.Trader() returns the whole
// exchange.Trader, so *account.Account does not satisfy Account, whose
// Trader() returns the narrow one, no matter how closely the two agree. This is the whole of the adapter, embed
// the real thing, and restate the one method whose type has to change.
type liveAccount struct{ *account.Account }

func (a liveAccount) Trader() Trader { return a.Account.Trader() }

// AcquireFunc is the hub lookup every use case goes through.
//
// A field on Service rather than a call to the hub, so a test can stand an
// account in front of the order path without a credential to decrypt or a
// socket to open. The server's SetAuth points it at the real hub and nothing
// else ever assigns it in a running daemon.
type AcquireFunc func(account.Key) (Account, func(), error)

// Ledger is this side's record of every order, from before it is sent
// until the venue is done with it.
//
// Narrow on purpose: store.Store has twenty methods and the order path uses
// nine of them. Naming those nine is what lets the order path be asked what
// it does about a duplicate, a timeout, or a venue that rejects, none of which
// a test could reach while the only way in was a live Postgres.
//
// The idempotency this describes is the reason the type exists at all: the row
// is claimed before the venue is called, so a double click or a browser
// resending on reconnect collides with a unique constraint instead of opening a
// second position.
type Ledger interface {
	ClaimOrder(ctx context.Context, o store.OrderRow) (store.OrderRow, bool, error)
	Order(ctx context.Context, userID, id uuid.UUID) (store.OrderRow, error)
	OrderByVenueID(ctx context.Context, userID uuid.UUID, venue domain.Venue, venueOrderID string) (store.OrderRow, error)
	OrderByClientID(ctx context.Context, userID uuid.UUID, venue domain.Venue, coid string) (store.OrderRow, error)
	MarkOrderSent(ctx context.Context, id uuid.UUID, venueOrderID string, status domain.OrderStatus, raw any) error
	MarkOrderFailed(ctx context.Context, id uuid.UUID, status domain.OrderStatus, reason string) error
	SetOrderLevels(ctx context.Context, id uuid.UUID, tp, sl float64) error
	ApplyOrderUpdate(ctx context.Context, userID uuid.UUID, o domain.Order, raw any) error
	RecentOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, limit int) ([]store.OrderRow, error)
}

// *store.Store already satisfies it. Stated here so that a signature drifting
// on either side is a compile error in this file rather than a surprise at the
// call that needed it.
var _ Ledger = (*store.Store)(nil)

// MarkFunc is the price an order is sized against.
//
// The second and last seam, for the same reason as the first: the price comes
// from a live venue websocket held in a feed.Board, and there is no way to put
// a trade on one from outside that package. Without this, every test of the
// order path stops at "there is no live price yet" and the three rules behind
// it, a stale account is refused, one market holds one order at a time, and
// every number is re-derived against the venue's own tick, stay unasserted.
//
// Production is the server's markPrice, read off its feed boards, and nothing
// else assigns it.
type MarkFunc func(domain.Venue, domain.Symbol) (float64, error)

// HubAcquire is what Service.Acquire is in production.
func HubAcquire(h *account.Hub) AcquireFunc {
	return func(k account.Key) (Account, func(), error) {
		a, release, err := h.Acquire(k)
		if err != nil {
			return nil, nil, err
		}
		return liveAccount{a}, release, nil
	}
}

// NoAccounts is what Service.Acquire is before SetAuth, and on a daemon that never
// calls it. The order routes are not registered without accounts, so this is
// unreachable in a running daemon by construction, it exists so that the
// unreachable case is an error rather than a nil call, and so a test that
// forgets to stand an account in is told which of the two it forgot.
func NoAccounts(account.Key) (Account, func(), error) {
	return nil, nil, errors.New("this daemon is not configured with accounts")
}
