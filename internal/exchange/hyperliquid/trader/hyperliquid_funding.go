package trader

import (
	"context"
	"fmt"
	"strconv"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// The account's funding payments, for the archive behind the position
// history: what each position was paid or charged while it was held.

// hlFundingPage is the most payments one userFunding call returns.
const hlFundingPage = 500

// hlFunding is one funding payment on one market, as userFunding writes it.
type hlFunding struct {
	Time  int64 `json:"time"`
	Delta struct {
		Coin string `json:"coin"`
		USDC string `json:"usdc"`
	} `json:"delta"`
}

// FundingHistory is every funding payment in [from, to], a page at a time.
//
// Charged by the row as well as by the call, as the venue prices a paged
// history, so the budget this process keeps agrees with the one the venue
// keeps for the address.
func (t *Trader) FundingHistory(ctx context.Context, from, to int64) ([]domain.FundingPayment, error) {
	var out []domain.FundingPayment
	seen := map[string]bool{}
	start := from
	for page := 0; page < 40 && start <= to; page++ {
		var rows []hlFunding
		if err := t.hlInfo(ctx, 20, map[string]any{
			"type": "userFunding", "startTime": start, "endTime": to,
		}, &rows); err != nil {
			return nil, fmt.Errorf("%s: funding history: %w", t.venue, err)
		}
		hyperliquid.Budget.Spend(float64(len(rows) / 20))
		last := start
		for _, r := range rows {
			if r.Delta.Coin == "" {
				continue
			}
			k := strconv.FormatInt(r.Time, 10) + "/" + r.Delta.Coin
			if !seen[k] {
				seen[k] = true
				out = append(out, domain.FundingPayment{
					Symbol: hyperliquid.SymbolOf(r.Delta.Coin), AtMS: r.Time, Amount: r.Delta.USDC,
				})
			}
			if r.Time > last {
				last = r.Time
			}
		}
		if len(rows) < hlFundingPage {
			break
		}
		// From the last payment's millisecond again: every market is paid at
		// the same moment, and a page can end partway through them.
		start = last
	}
	return out, nil
}
