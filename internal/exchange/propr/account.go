package propr

import (
	"context"
	"errors"
	"fmt"
	"net/url"
	"strconv"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// Positions is every open position, one per market.
//
// Propr can hold a long and a short on one coin at once, opened from its own
// app; this terminal is one-way and shows one position per market, so it shows
// the larger and says so in the log. Rows Propr leaves at zero after a close
// are dropped.
func (t *Trader) Positions(ctx context.Context) ([]domain.Position, error) {
	acct, err := t.accountID(ctx)
	if err != nil {
		return nil, err
	}
	raw, err := t.openPositions(ctx, acct)
	if err != nil {
		return nil, err
	}
	return netPositions(raw, t.warnHedge), nil
}

func (t *Trader) openPositions(ctx context.Context, acct string) ([]wirePosition, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wirePosition]
	if err := t.api.do(cctx, "GET", "/accounts/"+acct+"/positions?status=open&limit="+pageSize, nil, &resp); err != nil {
		return nil, err
	}
	return resp.Data, nil
}

func (t *Trader) warnHedge(sym domain.Symbol) {
	t.log.Warn("a long and a short are both open on one market; showing the larger. "+
		"Close one in Propr's own app", "symbol", sym)
}

// netPositions is one position per market, the larger side where both are
// open, zero rows dropped.
func netPositions(raw []wirePosition, both func(domain.Symbol)) []domain.Position {
	bySym := map[domain.Symbol]domain.Position{}
	var order []domain.Symbol
	for _, p := range raw {
		d := p.domain()
		if d.Qty == 0 {
			continue
		}
		cur, seen := bySym[d.Symbol]
		if !seen {
			order = append(order, d.Symbol)
			bySym[d.Symbol] = d
			continue
		}
		if both != nil {
			both(d.Symbol)
		}
		if d.Qty > cur.Qty {
			bySym[d.Symbol] = d
		}
	}
	out := make([]domain.Position, 0, len(order))
	for _, s := range order {
		out = append(out, bySym[s])
	}
	return out
}

// marginConfig is one market's leverage and margin mode on this account.
func (t *Trader) marginConfig(ctx context.Context, acct, coin string) (wireMarginConfig, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var mc wireMarginConfig
	err := t.api.do(cctx, "GET", "/accounts/"+acct+"/margin-config/"+url.PathEscape(coin), nil, &mc)
	return mc, err
}

func (t *Trader) putMarginConfig(ctx context.Context, acct string, mc wireMarginConfig, lev int, mode string) error {
	cctx, cancel := t.call(ctx)
	defer cancel()
	body := map[string]any{"exchange": "hyperliquid", "asset": mc.Asset, "marginMode": mode, "leverage": lev}
	return t.api.do(cctx, "PUT", "/accounts/"+acct+"/margin-config/"+url.PathEscape(mc.ConfigID), body, nil)
}

func atoi(s string) int {
	n, _ := strconv.Atoi(strings.SplitN(strings.TrimSpace(s), ".", 2)[0])
	return n
}

// SetLeverage sets one market's leverage, within Propr's cap for it.
func (t *Trader) SetLeverage(ctx context.Context, sym domain.Symbol, lev int) error {
	in, coin, err := t.market(ctx, sym)
	if err != nil {
		return err
	}
	if lev < 1 {
		return errors.New("propr: leverage starts at 1x")
	}
	if in.MaxLeverage > 0 && lev > in.MaxLeverage {
		return exchange.Declined{Msg: fmt.Sprintf("Propr allows at most %dx on %s.", in.MaxLeverage, in.Base)}
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return err
	}
	mc, err := t.marginConfig(ctx, acct, coin)
	if err != nil {
		return err
	}
	if atoi(mc.Leverage) != lev {
		if err := t.putMarginConfig(ctx, acct, mc, lev, mc.MarginMode); err != nil {
			return err
		}
	}
	t.remember(sym, domain.MarketSetting{MarginMode: modeOf(mc.MarginMode), Leverage: lev})
	return nil
}

// SetMarginType switches one market between cross and isolated.
func (t *Trader) SetMarginType(ctx context.Context, sym domain.Symbol, mode string) error {
	if mode != domain.MarginCross && mode != domain.MarginIsolated {
		return fmt.Errorf("propr: margin mode %q is neither cross nor isolated", mode)
	}
	_, coin, err := t.market(ctx, sym)
	if err != nil {
		return err
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return err
	}
	mc, err := t.marginConfig(ctx, acct, coin)
	if err != nil {
		return err
	}
	lev := atoi(mc.Leverage)
	if lev < 1 {
		lev = 1
	}
	if mc.MarginMode != mode {
		if err := t.putMarginConfig(ctx, acct, mc, lev, mode); err != nil {
			return err
		}
	}
	t.remember(sym, domain.MarketSetting{MarginMode: mode, Leverage: lev})
	return nil
}

// AdjustMargin: Propr has no call to move margin behind an isolated position.
func (t *Trader) AdjustMargin(context.Context, domain.Symbol, float64) error {
	return exchange.Declined{Msg: "Propr does not let margin be added to or taken from a position."}
}

// MarketSetting is one market's mode and leverage, read from Propr.
func (t *Trader) MarketSetting(ctx context.Context, sym domain.Symbol) (domain.MarketSetting, error) {
	_, coin, err := t.market(ctx, sym)
	if err != nil {
		return domain.MarketSetting{}, err
	}
	acct, err := t.accountID(ctx)
	if err != nil {
		return domain.MarketSetting{}, err
	}
	mc, err := t.marginConfig(ctx, acct, coin)
	if err != nil {
		return domain.MarketSetting{}, err
	}
	got := domain.MarketSetting{MarginMode: modeOf(mc.MarginMode), Leverage: atoi(mc.Leverage)}
	t.remember(sym, got)
	return got, nil
}

// MarketSettings is every market's setting this trader knows: those it has
// read or changed, and those with an open position, which are current.
//
// Propr has no call that lists them all. The account refreshes from this list
// straight after reading one market, so a list of open positions alone wiped
// the market just read, and the ticket showed no mode for it.
func (t *Trader) MarketSettings(ctx context.Context) (map[domain.Symbol]domain.MarketSetting, error) {
	pos, err := t.Positions(ctx)
	if err != nil {
		return nil, err
	}
	t.setMu.Lock()
	out := make(map[domain.Symbol]domain.MarketSetting, len(t.known)+len(pos))
	for s, v := range t.known {
		out[s] = v
	}
	t.setMu.Unlock()
	for _, p := range pos {
		out[p.Symbol] = domain.MarketSetting{MarginMode: p.MarginMode, Leverage: p.Leverage}
		t.remember(p.Symbol, out[p.Symbol])
	}
	return out, nil
}

func (t *Trader) remember(sym domain.Symbol, s domain.MarketSetting) {
	t.setMu.Lock()
	defer t.setMu.Unlock()
	if t.known == nil {
		t.known = map[domain.Symbol]domain.MarketSetting{}
	}
	t.known[sym] = s
}

func modeOf(m string) string {
	if m == domain.MarginIsolated {
		return m
	}
	return domain.MarginCross
}

func (t *Trader) MarginTypes(ctx context.Context) (map[domain.Symbol]string, error) {
	set, err := t.MarketSettings(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[domain.Symbol]string, len(set))
	for s, v := range set {
		out[s] = v.MarginMode
	}
	return out, nil
}
