package propr

import (
	"context"
	"math"
	"strconv"
	"time"

	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// The profile's value and profit history for a Propr account, in the shape
// Hyperliquid's portfolio comes in, so the profile draws both the same way.
//
// Propr keeps no such series, so it is put together from Propr's own figures:
// the account's cash balance now, every trade's closed PnL less its fee, and
// the equity now. Nothing goes in or out of a Propr account but trading, so
// the balance it started with is the balance now less everything closed, the
// balance at any moment is that start plus what had closed by then, and the
// last point is the equity, open profit included, as the challenge reads it.
// Profit is value less the start.

// Portfolio reads the active attempt and its trades.
func (t *Trader) Portfolio(ctx context.Context) (map[string]hyperliquid.PortfolioWindow, error) {
	a, err := t.active(ctx, true)
	if err != nil {
		return nil, err
	}
	trs, err := t.trades(ctx, 0, time.Now().UnixMilli())
	if err != nil {
		return nil, err
	}
	balance := num(a.Account.Balance)
	equity := balance + num(a.Account.TotalUnrealizedPnl)
	return portfolioFrom(balance, equity, trs, time.Now()), nil
}

// portfolioWindows are the windows by the name the profile reads, and how far
// back each reaches; zero is all of it.
var portfolioWindows = []struct {
	name string
	back time.Duration
}{
	{"day", 24 * time.Hour},
	{"week", 7 * 24 * time.Hour},
	{"month", 30 * 24 * time.Hour},
	{"all", 0},
}

// portfolioFrom is the arithmetic, apart from the reads so it can be tested.
// balance is the cash balance now; trs may come in any order.
func portfolioFrom(balance, equity float64, trs []wireTrade, now time.Time) map[string]hyperliquid.PortfolioWindow {
	type step struct {
		ms  int64
		net float64
	}
	steps := make([]step, 0, len(trs))
	for _, tr := range trs {
		steps = append(steps, step{ms(tr.ExecutedAt), num(tr.RealizedPnl) - num(tr.Fee)})
	}
	// Oldest first.
	for i := 1; i < len(steps); i++ {
		for j := i; j > 0 && steps[j].ms < steps[j-1].ms; j-- {
			steps[j], steps[j-1] = steps[j-1], steps[j]
		}
	}

	initial := balance
	for _, st := range steps {
		initial -= st.net
	}

	nowMS := now.UnixMilli()
	first := nowMS
	if len(steps) > 0 {
		first = steps[0].ms
	}
	out := map[string]hyperliquid.PortfolioWindow{}
	for _, w := range portfolioWindows {
		from := first
		if w.back > 0 {
			from = nowMS - w.back.Milliseconds()
		}
		// The cash balance where the window begins: the start plus everything
		// closed before it.
		cash := initial
		i := 0
		for ; i < len(steps) && steps[i].ms < from; i++ {
			cash += steps[i].net
		}
		var win hyperliquid.PortfolioWindow
		add := func(at int64, value float64) {
			win.Value = append(win.Value, point(at, value))
			win.PnL = append(win.PnL, point(at, value-initial))
		}
		if from < nowMS {
			add(from, cash)
		}
		for ; i < len(steps); i++ {
			cash += steps[i].net
			add(steps[i].ms, cash)
		}
		add(nowMS, equity)
		out[w.name] = win
	}
	return out
}

func point(at int64, v float64) hyperliquid.PortfolioPoint {
	return hyperliquid.PortfolioPoint{MS: at, Amount: strconv.FormatFloat(math.Round(v*1e6)/1e6, 'f', -1, 64)}
}
