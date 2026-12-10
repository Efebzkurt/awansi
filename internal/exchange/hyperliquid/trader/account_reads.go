package trader

import (
	"context"
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Balance is the account's equity on this venue, with the whole collateral
// sheet behind it.
func (t *Trader) Balance(ctx context.Context) (domain.VenueBalance, error) {
	out, err := t.hlBalance(ctx)
	if err != nil {
		return domain.VenueBalance{}, fmt.Errorf("%s: balance: %w", t.venue, err)
	}
	return out, nil
}

// Positions lists what is open on this venue. The venue lists a market it
// has closed out as a row of size zero; State.Positions leaves those out, or
// every symbol ever traded would draw a flat position on the chart.
//
// Every exchange's, each read from its own clearinghouse. A builder exchange
// that cannot be read fails the list rather than leaving its positions out:
// a position missing from this list is read as closed.
func (t *Trader) Positions(ctx context.Context) ([]domain.Position, error) {
	var out []domain.Position
	for _, d := range t.dexes() {
		req := map[string]any{"type": "clearinghouseState"}
		if d != "" {
			req["dex"] = d
		}
		var st hyperliquid.State
		if err := t.hlInfo(ctx, 2, req, &st); err != nil {
			return nil, fmt.Errorf("%s: positions: %w", t.venue, err)
		}
		out = append(out, st.Positions()...)
	}
	if out == nil {
		out = []domain.Position{}
	}
	return out, nil
}
