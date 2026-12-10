package trader

import (
	"context"
	"errors"
	"fmt"
	"math"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Hyperliquid keeps a market's leverage and its margin mode as one setting,
// changed by one action, updateLeverage, which carries both. Sent with the
// mode left to a default, changing the leverage on a market somebody had set
// to isolated in Hyperliquid's own app would quietly make it cross. Every change here sends
// the half that is not changing as it currently is, read from the venue first
// when this process does not already know it.

// hlUser is the account address every Hyperliquid read is made for.
func (t *Trader) hlUser() (string, error) {
	if t.hl == nil || t.hl.user == "" {
		return "", errors.New("hyperliquid: no account address on this key")
	}
	return t.hl.user, nil
}

// hlSetting is how one market is set up on this account: from what this
// process last read or set, or else from the venue.
func (t *Trader) hlSetting(ctx context.Context, sym domain.Symbol) (string, int, error) {
	t.mu.RLock()
	mode, haveMode := t.marginType[sym]
	lev, haveLev := t.leverage[sym]
	t.mu.RUnlock()
	if haveMode && haveLev {
		return mode, lev, nil
	}
	return t.hlReadSetting(ctx, sym)
}

// hlReadSetting asks the venue how one market is set up, position or none, and
// keeps the answer.
func (t *Trader) hlReadSetting(ctx context.Context, sym domain.Symbol) (string, int, error) {
	m, err := t.resolve(ctx, sym)
	if err != nil {
		return "", 0, err
	}
	user, err := t.hlUser()
	if err != nil {
		return "", 0, err
	}
	cctx, cancel := t.call(ctx)
	defer cancel()
	// Charged without waiting. This read sits on the order path, the first
	// order on a market asks it, and an order must not queue behind a chart
	// loading its history: one waited half a second here while a range chart
	// held the budget. It is small beside the headroom Budget keeps under the
	// venue's limit.
	hyperliquid.Budget.Spend(20)
	var raw map[string]any
	if err := t.hl.info(cctx, map[string]any{
		"type": "activeAssetData", "user": user, "coin": m.coin,
	}, &raw); err != nil {
		return "", 0, fmt.Errorf("%s: reading how %s is set up: %w", t.venue, sym, err)
	}
	mode, lev := readAssetSetting(raw)
	if mode == "" || lev <= 0 {
		return "", 0, fmt.Errorf("%s: could not read how %s is set up", t.venue, sym)
	}
	t.mu.Lock()
	t.marginType[sym], t.leverage[sym] = mode, lev
	t.mu.Unlock()
	return mode, lev, nil
}

// readAssetSetting reads activeAssetData's {"leverage":{"type","value"}}.
func readAssetSetting(m map[string]any) (string, int) {
	l := asMap(m["leverage"])
	mode := ""
	switch strings.ToLower(fmt.Sprint(l["type"])) {
	case "cross":
		mode = domain.MarginCross
	case "isolated":
		mode = domain.MarginIsolated
	}
	return mode, leverageOf(l["value"])
}

// hlUpdateLeverage sends one updateLeverage with both halves stated.
func (t *Trader) hlUpdateLeverage(ctx context.Context, sym domain.Symbol, mode string, lev int) error {
	m, err := t.resolve(ctx, sym)
	if err != nil {
		return err
	}
	if mode == domain.MarginCross && m.inst.OnlyIsolated {
		return fmt.Errorf("Hyperliquid trades %s on isolated margin only", sym)
	}
	cctx, cancel := t.call(ctx)
	defer cancel()
	if _, err := t.hl.send(cctx, hyperliquid.UpdateLeverageAction{
		Type: "updateLeverage", Asset: m.asset, IsCross: mode == domain.MarginCross, Leverage: lev,
	}); err != nil {
		return hlSettingAnswer(sym, err)
	}
	t.mu.Lock()
	t.marginType[sym], t.leverage[sym] = mode, lev
	t.mu.Unlock()
	return nil
}

// hlSettingAnswer reads Hyperliquid's refusal of a leverage or margin change.
//
// The common one is a margin mode change on a market with a position open,
// which Hyperliquid does not allow, and it reads better as what to do than as
// the venue's sentence.
func hlSettingAnswer(sym domain.Symbol, err error) error {
	said := strings.ToLower(err.Error())
	if strings.Contains(said, "open position") || strings.Contains(said, "cannot switch") {
		return fmt.Errorf("Hyperliquid will not change the margin mode on %s while a "+
			"position is open on it. Close the position, then try again", sym)
	}
	if s := venueSaid(err); s != "" {
		return fmt.Errorf("Hyperliquid would not change %s: %s", sym, s)
	}
	return fmt.Errorf("hyperliquid: changing %s: %w", sym, err)
}

func (t *Trader) hlSetLeverage(ctx context.Context, sym domain.Symbol, lev int) error {
	mode, cur, err := t.hlSetting(ctx, sym)
	if err != nil {
		return err
	}
	if cur == lev {
		return nil
	}
	// A market that refuses cross is changed as isolated whatever was last
	// remembered for it, so a leverage change is never refused over the half
	// that was not changing.
	if m, err := t.resolve(ctx, sym); err == nil && m.inst.OnlyIsolated {
		mode = domain.MarginIsolated
	}
	return t.hlUpdateLeverage(ctx, sym, mode, lev)
}

func (t *Trader) hlSetMarginType(ctx context.Context, sym domain.Symbol, mode string) error {
	cur, lev, err := t.hlSetting(ctx, sym)
	if err != nil {
		return err
	}
	if cur == mode {
		return nil
	}
	return t.hlUpdateLeverage(ctx, sym, mode, lev)
}

// hlMarketSettings is what this process knows, refreshed from the positions,
// which carry their market's setting. A market with nothing open is read when
// it is first needed, see hlSetting, and is otherwise left out rather than
// guessed at.
func (t *Trader) hlMarketSettings(ctx context.Context) (map[domain.Symbol]domain.MarketSetting, error) {
	positions, err := t.Positions(ctx)
	if err != nil {
		return nil, err
	}
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, p := range positions {
		if p.MarginMode != "" {
			t.marginType[p.Symbol] = p.MarginMode
		}
		if p.Leverage > 0 {
			t.leverage[p.Symbol] = p.Leverage
		}
	}
	out := map[domain.Symbol]domain.MarketSetting{}
	for sym, mode := range t.marginType {
		out[sym] = domain.MarketSetting{MarginMode: mode, Leverage: t.leverage[sym]}
	}
	return out, nil
}

// usdcMicros is a USDC amount as Hyperliquid's margin actions count it: whole
// millionths, USDC's own six places.
//
// Not the rounding a size goes through, which uses the market's size decimals,
// a property of the coin and nothing to do with dollars: rounded that way, 10.7
// USDC of margin on DOGE, which sizes in whole coins, went out as 10.
func usdcMicros(amount float64) (int64, error) {
	if math.IsNaN(amount) || math.IsInf(amount, 0) || amount == 0 {
		return 0, errors.New("that is not an amount of margin")
	}
	// Toward zero, so a removal is never larger than what was asked for.
	return int64(math.Trunc(amount * 1e6)), nil
}

func (t *Trader) hlAdjustMargin(ctx context.Context, sym domain.Symbol, delta float64) error {
	m, err := t.resolve(ctx, sym)
	if err != nil {
		return err
	}
	ntli, err := usdcMicros(delta)
	if err != nil {
		return err
	}
	if delta < 0 && m.inst.StrictIsolated {
		return fmt.Errorf("Hyperliquid does not let margin be taken out of %s while the position is open. "+
			"It comes back when the position closes", sym)
	}
	cctx, cancel := t.call(ctx)
	defer cancel()
	// One-way accounts, which is all this terminal trades: the side is the
	// venue's for hedged positions and true is its default.
	_, err = t.hl.send(cctx, hyperliquid.UpdateIsolatedMarginAction{
		Type: "updateIsolatedMargin", Asset: m.asset, IsBuy: true, Ntli: int(ntli),
	})
	return positionMarginAnswer(t.venue, sym, delta, err)
}

// fillMemo is one account-wide read of fills.
type fillMemo struct {
	since int64
	at    time.Time
	fills []domain.Fill
}

// fillMemoFor is how long one read of the account's fills answers for.
const fillMemoFor = 10 * time.Second

// hlMyTrades is MyTrades for a venue that only answers for the whole account.
//
// The repair asks once per market that might have traded, and Hyperliquid's
// fills endpoint takes no market: each of those asks would be the same
// twenty-weight read of every fill, filtered afterwards. So the account is read
// once, and every market in the same pass is answered from that read.
func (t *Trader) hlMyTrades(ctx context.Context, sym domain.Symbol, sinceMS int64) ([]domain.Fill, error) {
	t.fillsMu.Lock()
	defer t.fillsMu.Unlock()

	if m := t.fills; m.at.IsZero() || time.Since(m.at) > fillMemoFor || sinceMS < m.since {
		// The latest fills, or every fill since a time. Twenty to the budget,
		// and one more per twenty fills that come back.
		req := map[string]any{"type": "userFills"}
		if sinceMS > 0 {
			req = map[string]any{"type": "userFillsByTime", "startTime": sinceMS}
		}
		var raw []hyperliquid.Fill
		if err := t.hlInfo(ctx, 20, req, &raw); err != nil {
			return nil, fmt.Errorf("%s: my trades: %w", t.venue, err)
		}
		hyperliquid.Budget.Spend(float64(len(raw) / 20))
		all := make([]domain.Fill, 0, len(raw))
		for _, f := range raw {
			all = append(all, f.Domain())
		}
		t.fills = fillMemo{since: sinceMS, at: time.Now(), fills: all}
	}

	out := make([]domain.Fill, 0)
	for _, f := range t.fills.fills {
		if (sym == "" || f.Symbol == sym) && f.AtMS >= sinceMS {
			out = append(out, f)
		}
	}
	return out, nil
}
