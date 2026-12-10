package trader

import (
	"context"
	"strconv"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// hlModeFor is how long an account's mode is believed before it is asked
// again. It changes only when the person switches it, which is rare and done
// on the venue's own site, and the balance is read every pass.
const hlModeFor = 10 * time.Minute

// hlBalance is the Hyperliquid account's headline, read from the venue's own
// three answers: the perpetuals state, the spot balance and the account mode.
// Either ledger read alone is wrong on a unified account. See
// hyperliquid.Headline.
func (t *Trader) hlBalance(ctx context.Context) (domain.VenueBalance, error) {
	perps, err := t.hlStates(ctx)
	if err != nil {
		return domain.VenueBalance{}, err
	}
	var spot struct {
		Balances []struct {
			Coin  string `json:"coin"`
			Total string `json:"total"`
		} `json:"balances"`
	}
	if err := t.hlInfo(ctx, 2, map[string]any{"type": "spotClearinghouseState"}, &spot); err != nil {
		return domain.VenueBalance{}, err
	}
	var usdc float64
	for _, b := range spot.Balances {
		if b.Coin == hyperliquid.Settle {
			usdc, _ = strconv.ParseFloat(b.Total, 64)
		}
	}
	mode := t.hlAccountMode(ctx)

	out := hyperliquid.HeadlineAll(perps, usdc, hyperliquid.Unified(mode))
	if out.AtMS == 0 {
		out.AtMS = time.Now().UnixMilli()
	}
	return out, nil
}

// hlStates is every exchange's perpetuals state, keyed by exchange. The main
// list's failing fails the read; a builder exchange's failing leaves it out,
// so a hiccup on xyz never blanks the crypto balance.
func (t *Trader) hlStates(ctx context.Context) (map[string]hyperliquid.State, error) {
	out := map[string]hyperliquid.State{}
	for _, d := range t.dexes() {
		req := map[string]any{"type": "clearinghouseState"}
		if d != "" {
			req["dex"] = d
		}
		var st hyperliquid.State
		if err := t.hlInfo(ctx, 2, req, &st); err != nil {
			if d == "" {
				return nil, err
			}
			t.log.Debug("hyperliquid builder exchange state", "dex", d, "err", err)
			continue
		}
		out[d] = st
	}
	return out, nil
}

// hlAccountMode is the account's mode, unifiedAccount, portfolioMargin or
// disabled, asked at most once in hlModeFor. A failed read keeps the last
// answer, and with none it is empty, which reads as manual.
func (t *Trader) hlAccountMode(ctx context.Context) string {
	t.hlMu.Lock()
	mode, at := t.hlMode, t.hlModeAt
	t.hlMu.Unlock()
	if !at.IsZero() && time.Since(at) < hlModeFor {
		return mode
	}
	var got string
	if err := t.hlInfo(ctx, 2, map[string]any{"type": "userAbstraction"}, &got); err != nil {
		t.log.Debug("hyperliquid account mode", "err", err)
		return mode
	}
	t.hlMu.Lock()
	if got != t.hlMode {
		t.log.Info("hyperliquid account mode", "mode", got)
	}
	t.hlMode, t.hlModeAt = got, time.Now()
	t.hlMu.Unlock()
	return got
}

// AccountOpenOrders is every order resting on the account, read from each
// exchange it trades on. The daemon no longer holds a socket that pushes the
// list; the browser does, see AccountSource.
func (t *Trader) AccountOpenOrders(ctx context.Context) ([]domain.Order, error) {
	return t.OpenOrdersFor(ctx, "")
}
