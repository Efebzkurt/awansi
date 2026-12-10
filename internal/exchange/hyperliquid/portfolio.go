package hyperliquid

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"

	"github.com/efebzkurt/awansi/internal/httpx"
)

// What an account has been worth, and what it has made, over the windows
// Hyperliquid keeps: a day, a week, a month and all time.
//
// Hyperliquid works these out itself, so they agree with its own portfolio
// page to the cent. The profit series leaves deposits and withdrawals out,
// which is the difference between "how much is in the account" and "how
// much has trading made", and the second is the one a profit chart is for.

// PortfolioPoint is one reading: when, and the amount as Hyperliquid writes
// it. Marshalled as a pair, [ms, "amount"], the shape it arrives in.
type PortfolioPoint struct {
	MS     int64
	Amount string
}

func (p PortfolioPoint) MarshalJSON() ([]byte, error) {
	return json.Marshal([]any{p.MS, p.Amount})
}

func (p *PortfolioPoint) UnmarshalJSON(b []byte) error {
	var raw [2]json.RawMessage
	if err := json.Unmarshal(b, &raw); err != nil {
		return err
	}
	if err := json.Unmarshal(raw[0], &p.MS); err != nil {
		return err
	}
	return json.Unmarshal(raw[1], &p.Amount)
}

// PortfolioWindow is one window's two series.
type PortfolioWindow struct {
	Value []PortfolioPoint `json:"value"`
	PnL   []PortfolioPoint `json:"pnl"`
}

// portfolioWindows are the windows passed on, by Hyperliquid's name for each
// and the name they are passed on under. The perp-only copies it also sends
// are the same figures on an account that only trades perpetuals, which is
// every account here.
var portfolioWindows = map[string]string{
	"day":     "day",
	"week":    "week",
	"month":   "month",
	"allTime": "all",
}

// Portfolio reads an account's value and profit history.
func (m *Market) Portfolio(ctx context.Context, user string) (map[string]PortfolioWindow, error) {
	raw, err := json.Marshal(map[string]any{"type": "portfolio", "user": user})
	if err != nil {
		return nil, err
	}
	if err := Budget.Take(ctx, 20); err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.base+"/info", bytes.NewReader(raw))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	// A list of [name, window] pairs rather than an object.
	var pairs [][2]json.RawMessage
	if err := httpx.DoJSON(m.http, req, &pairs, "hyperliquid"); err != nil {
		return nil, err
	}
	out := map[string]PortfolioWindow{}
	for _, pair := range pairs {
		var name string
		if err := json.Unmarshal(pair[0], &name); err != nil {
			return nil, fmt.Errorf("hyperliquid portfolio: %w", err)
		}
		as, ok := portfolioWindows[name]
		if !ok {
			continue
		}
		var w struct {
			Value []PortfolioPoint `json:"accountValueHistory"`
			PnL   []PortfolioPoint `json:"pnlHistory"`
		}
		if err := json.Unmarshal(pair[1], &w); err != nil {
			return nil, fmt.Errorf("hyperliquid portfolio %s: %w", name, err)
		}
		out[as] = PortfolioWindow{Value: w.Value, PnL: w.PnL}
	}
	return out, nil
}
