package trader

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The account's history, read from the venue's own records. Hyperliquid's is
// read in hyperliquid_history.go; these are the names the account calls it by.

// Listed reports whether the venue still lists a market as a live perpetual.
//
// False for one it has delisted, which the history uses to stop reading a
// market that refuses every read. A failure to load the list at all is read
// as listed: the answer then is to try again, not to give up on the market.
func (t *Trader) Listed(ctx context.Context, sym domain.Symbol) bool {
	if _, err := t.resolve(ctx, sym); err != nil {
		t.mu.RLock()
		loaded := t.loaded
		t.mu.RUnlock()
		return !loaded
	}
	return true
}

// HistorySupported reports whether this trader can read the venue's history.
func (t *Trader) HistorySupported() bool { return true }

// HistoryLimits is how far back the venue keeps an account's records, and how
// long it keeps an order that ended without a fill.
//
// Hyperliquid deletes nothing after a set time. It keeps the most recent ten
// thousand fills and two thousand orders, cancelled ones with the rest, so an
// order that never filled is kept exactly as long as one that did.
func (t *Trader) HistoryLimits() (retention, unfilled time.Duration) {
	return 89 * 24 * time.Hour, 89 * 24 * time.Hour
}

// TradeHistory lists one symbol's executions with a time in [from, to].
func (t *Trader) TradeHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.TradeRecord, error) {
	return t.hlTradeHistory(ctx, sym, from, to)
}

// OrderHistory lists one symbol's orders created in [from, to].
func (t *Trader) OrderHistory(ctx context.Context, sym domain.Symbol, from, to int64) ([]domain.OrderRecord, error) {
	return t.hlOrderHistory(ctx, sym, from, to)
}

// OrderRecordByID asks for one order again, for one the archive holds as open.
//
// Found reports whether the venue still has it: not found is an answer about
// the order, not a failed request, and the caller decides what an order in
// that state may be shown as.
func (t *Trader) OrderRecordByID(ctx context.Context, _ domain.OrderKind, sym domain.Symbol, id string) (domain.OrderRecord, bool, error) {
	return t.hlOrderRecordByID(ctx, sym, id)
}

// IncomeSymbols lists every symbol with any fill or funding in [from, to].
//
// This is how the history finds the markets to ask about.
func (t *Trader) IncomeSymbols(ctx context.Context, from, to int64) ([]domain.Symbol, error) {
	return t.hlIncomeSymbols(ctx, from, to)
}
