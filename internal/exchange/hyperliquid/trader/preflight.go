package trader

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Preflight proves a credential works, and refuses the ones that should not be
// stored.
//
// Read-only on purpose. Only a real order proves that signing works on the
// wire, but placing one when somebody connects a key spends their money without
// being asked. See hlPreflight for what is asked instead.
func (t *Trader) Preflight(ctx context.Context) (domain.KeyInfo, error) {
	return t.hlPreflight(ctx)
}
