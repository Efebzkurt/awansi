package exchange

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Declined is a request a trader turned down itself, before anything was
// sent, because the venue would not do what was asked the way it was asked:
// a limit moved through the market, on a venue whose modify cancels such an
// order rather than moving it.
//
// Not the venue refusing. Nothing left this process, so the request is what
// was wrong, and the caller answers it as one rather than as an exchange that
// failed.
type Declined struct{ Msg string }

func (d Declined) Error() string { return d.Msg }

// Trader is the signed half of one venue, for one user's key: everything that
// reads or changes an account.
//
// It is the private seam beside Market's public one. internal/account,
// internal/trading and internal/credentials hold a Trader and never a venue's
// own type, so a second exchange is a package that implements this and one
// line in internal/exchange/venues, and nothing that calls it changes.
//
// The callers keep narrower interfaces of their own (trading.Trader,
// account's historyReads, credentials.Checker); this is the whole of what a
// venue has to provide for all of them at once.
type Trader interface {
	Venue() domain.Venue
	// Close stops anything the trader holds open. Safe to call more than once.
	Close() error

	// Preflight proves a key works and says what it may do, before it is kept.
	Preflight(ctx context.Context) (domain.KeyInfo, error)
	// KeyProblem is the venue's last word on whether it still accepts the key,
	// where reading the account does not prove it. ok is false while unknown.
	KeyProblem(ctx context.Context) (problem string, ok bool)

	// Markets is what this account can trade, with the venue's own steps and
	// minimums. Warm loads it ahead of the first order.
	Markets(ctx context.Context) (map[domain.Symbol]domain.Instrument, error)
	Warm(ctx context.Context) error
	// Listed reports whether the venue still lists a market.
	Listed(ctx context.Context, sym domain.Symbol) bool
	LeverageTiers(ctx context.Context) (map[domain.Symbol][]domain.LeverageTier, error)

	Balance(ctx context.Context) (domain.VenueBalance, error)
	Positions(ctx context.Context) ([]domain.Position, error)

	// Orders. Place returns the entry and any protective legs placed with it.
	Place(ctx context.Context, req domain.PlaceOrder) (domain.Order, []domain.Order, error)
	Cancel(ctx context.Context, sym domain.Symbol, venueOrderID string, trigger bool) (domain.Order, error)
	Order(ctx context.Context, sym domain.Symbol, venueOrderID, clientOrderID string) (domain.Order, error)
	OpenOrdersFor(ctx context.Context, sym domain.Symbol) ([]domain.Order, error)
	// AccountOpenOrders is every resting order, on every market.
	AccountOpenOrders(ctx context.Context) ([]domain.Order, error)
	// ListsWholeAccount is true where the venue answers "what is open" for the
	// whole account in one read, rather than one market at a time.
	ListsWholeAccount() bool
	Protect(ctx context.Context, p domain.Protection) ([]domain.Order, error)
	AmendOrder(ctx context.Context, a domain.OrderAmend) (domain.Order, error)
	AmendProtection(ctx context.Context, a domain.BracketAmend) ([]domain.Order, error)

	// Per-market settings, and margin moved behind an isolated position.
	SetLeverage(ctx context.Context, sym domain.Symbol, lev int) error
	SetMarginType(ctx context.Context, sym domain.Symbol, mode string) error
	AdjustMargin(ctx context.Context, sym domain.Symbol, delta float64) error
	MarketSettings(ctx context.Context) (map[domain.Symbol]domain.MarketSetting, error)
	// MarketSetting is one market's, read from the venue even where nothing is
	// open on it, which MarketSettings may not know about.
	MarketSetting(ctx context.Context, sym domain.Symbol) (domain.MarketSetting, error)
	MarginTypes(ctx context.Context) (map[domain.Symbol]string, error)

	// Fills since a time, and the archived history behind the history tabs.
	MyTrades(ctx context.Context, sym domain.Symbol, sinceMS int64) ([]domain.Fill, error)
	HistorySupported() bool
	HistoryLimits() (retention, unfilled time.Duration)
	IncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error)
	TradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error)
	OrderHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error)
	OrderRecordByID(ctx context.Context, kind domain.OrderKind, sym domain.Symbol, id string) (domain.OrderRecord, bool, error)

	// Where a browser reads this account itself, see domain.AccountSource.
	// The daemon holds no account socket: what is on screen comes from the
	// browser's own, and the daemon reads the account when it must decide.
	AccountSource(ctx context.Context) (domain.AccountSource, error)
}

// Streamer is a trader whose account the daemon reads and relays, for a venue
// a browser cannot read itself (Propr, whose socket takes the key in a header).
// Optional: a trader that is one has its events folded into the account and
// sent to the tabs, and is never asked for an AccountSource.
//
// Stream runs until ctx ends, sending everything the venue says to sink.
type Streamer interface {
	Stream(ctx context.Context, sink func(domain.AccountEvent))
}
