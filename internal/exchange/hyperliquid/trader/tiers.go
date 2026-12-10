package trader

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// LeverageTiers is every market's leverage ladder: how big a position may be at
// each multiplier.
//
// The whole ladder rather than its top rung: the top rung is the ceiling the
// slider offers, and the rest is how big a position the venue allows at the
// multiplier chosen, which an order over it is refused for. Hyperliquid
// publishes its ladders with its listing, unsigned, so the public adapter
// answers.
func (t *Trader) LeverageTiers(ctx context.Context) (map[domain.Symbol][]domain.LeverageTier, error) {
	return hyperliquid.Shared().LeverageTiers(ctx)
}
