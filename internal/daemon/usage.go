package daemon

import (
	"context"
	"log/slog"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// logUsage writes one line a minute about what this process spends of
// Hyperliquid's per-IP allowance, and on what.
//
// Every request this daemon makes leaves one server IP, and the venue counts
// them per IP: 1200 weight a minute and ten websockets. Accounts are streamed
// by the browsers, from their own IPs, see domain.AccountSource. The line is
// how a deployment finds out how close it runs, from the figures rather than
// from an estimate.
func logUsage(ctx context.Context, log *slog.Logger, hub *account.Hub) {
	t := time.NewTicker(time.Minute)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		spent, waits, left := hyperliquid.Budget.Usage()
		args := []any{"weight_spent", int(spent), "weight_left", int(left), "waits", waits}
		if hub != nil {
			resident, watched := hub.Census()
			args = append(args, "accounts_resident", resident, "accounts_watched", watched)
		}
		log.Info("hyperliquid usage", args...)
	}
}
