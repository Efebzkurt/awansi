package trader

import (
	"context"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
)

// AccountSource is where a browser reads this account from Hyperliquid itself.
//
// The daemon used to hold a socket per account and forward what it said, and
// Hyperliquid limits every IP to ten streamed accounts and 1200 weight a
// minute: one server could show eight people their accounts live. Hyperliquid
// publishes any account to anyone who asks, so the browser asks, from its own
// IP. Nothing secret is in this: the address is public on chain, and the key
// that signs orders stays here.
//
// The host follows the one orders go to, so a daemon on the testnet points
// its browsers at the testnet. The exchanges are the ones the listing has
// loaded, warmed first so a tab connecting before any order still hears
// about xyz.
func (t *Trader) AccountSource(ctx context.Context) (domain.AccountSource, error) {
	user, err := t.hlUser()
	if err != nil {
		return domain.AccountSource{}, err
	}
	_ = t.Warm(ctx)
	base := strings.TrimRight(t.hl.base, "/")
	ws := "wss://" + strings.TrimPrefix(strings.TrimPrefix(base, "https://"), "http://") + "/ws"
	if strings.HasPrefix(base, "http://") {
		ws = "ws://" + strings.TrimPrefix(base, "http://") + "/ws"
	}
	return domain.AccountSource{
		Venue: t.venue, Address: user,
		InfoURL: base + "/info", WSURL: ws,
		Dexes: t.dexes(),
	}, nil
}
