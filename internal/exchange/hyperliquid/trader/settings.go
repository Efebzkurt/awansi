package trader

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
)

// SetLeverage sets leverage for one symbol, if it is not already there.
func (t *Trader) SetLeverage(ctx context.Context, sym domain.Symbol, lev int) error {
	if lev <= 0 {
		return nil
	}
	return t.hlSetLeverage(ctx, sym, lev)
}

// MarketSettings is how each market this account can trade is set up. The
// terminal needs both per market because the venue scopes both to a market:
// there is no account-wide leverage to read instead.
func (t *Trader) MarketSettings(ctx context.Context) (map[domain.Symbol]domain.MarketSetting, error) {
	return t.hlMarketSettings(ctx)
}

// MarketSetting is how one market is set up, asked of the venue whether or not
// anything is open on it. MarketSettings knows only the markets a position or
// an order has told it about, and a market nobody is in is exactly the one
// whose margin mode can still be changed.
func (t *Trader) MarketSetting(ctx context.Context, sym domain.Symbol) (domain.MarketSetting, error) {
	mode, lev, err := t.hlReadSetting(ctx, sym)
	if err != nil {
		return domain.MarketSetting{}, err
	}
	return domain.MarketSetting{MarginMode: mode, Leverage: lev}, nil
}

// MarginTypes is how each market is margined, read off MarketSettings.
func (t *Trader) MarginTypes(ctx context.Context) (map[domain.Symbol]string, error) {
	settings, err := t.MarketSettings(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[domain.Symbol]string, len(settings))
	for sym, s := range settings {
		if s.MarginMode != "" {
			out[sym] = s.MarginMode
		}
	}
	return out, nil
}

func leverageOf(v any) int {
	switch n := v.(type) {
	case int:
		return n
	case int64:
		return int(n)
	case float64:
		return int(n)
	case string:
		if f, ok := parseFloat(n); ok {
			return int(f)
		}
	}
	return 0
}
