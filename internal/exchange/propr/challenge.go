package propr

import (
	"context"
	"fmt"
	"math"
	"time"
)

// Challenge is where the active attempt stands against its rules, in dollars.
// It is what the balance menu draws under Propr's row, and what tells the
// ticket how much room is left today.
type Challenge struct {
	Label  string `json:"label"`
	Status string `json:"status"`

	Initial float64 `json:"initial"`
	Balance float64 `json:"balance"`
	Equity  float64 `json:"equity"`

	// TargetEquity is where the challenge passes.
	TargetEquity float64 `json:"target_equity"`
	// DrawdownFloor is the equity the max drawdown fails it at; "static"
	// holds it at the start, "trailing" lifts it with the high-water mark.
	DrawdownFloor float64 `json:"drawdown_floor"`
	DrawdownType  string  `json:"drawdown_type"`
	// DayStart is the equity the day began at, and DailyFloor where today's
	// loss limit fails it. Propr does not publish either; they are worked out
	// from today's trades, see dayStart.
	DayStart   float64 `json:"day_start"`
	DailyFloor float64 `json:"daily_floor"`

	ProfitTargetPct float64 `json:"profit_target_pct"`
	MaxDrawdownPct  float64 `json:"max_drawdown_pct"`
	MaxDailyLossPct float64 `json:"max_daily_loss_pct"`

	AtMS int64 `json:"at_ms"`
}

// Challenge reads the active attempt and today's trades.
func (t *Trader) Challenge(ctx context.Context) (Challenge, error) {
	a, err := t.active(ctx, true)
	if err != nil {
		return Challenge{}, err
	}
	rules, ok := currentRules(a)
	if !ok {
		return Challenge{}, fmt.Errorf("propr: the challenge's rules did not come with it")
	}
	today, err := t.realizedSince(ctx, a.AccountID, midnightUTC(time.Now()))
	if err != nil {
		return Challenge{}, err
	}
	return figures(a, rules, today, time.Now()), nil
}

// figures is the arithmetic, apart from the reads so it can be tested.
func figures(a wireAttempt, rules wirePhaseRules, realizedToday float64, now time.Time) Challenge {
	initial := num(a.Challenge.InitialBalance)
	for _, p := range a.Phases {
		if p.AttemptPhaseID == a.CurrentPhaseID && num(p.StartingBalance) > 0 {
			initial = num(p.StartingBalance)
		}
	}
	balance := num(a.Account.Balance)
	equity := balance + num(a.Account.TotalUnrealizedPnl)

	c := Challenge{
		Label: label(a), Status: a.Status,
		Initial: initial, Balance: balance, Equity: equity,
		ProfitTargetPct: num(rules.ProfitTargetPercent),
		MaxDrawdownPct:  num(rules.MaxDrawdownPercent),
		MaxDailyLossPct: num(rules.MaxDailyLossPercent),
		DrawdownType:    rules.DrawdownType,
		AtMS:            now.UnixMilli(),
	}
	c.TargetEquity = initial * (1 + c.ProfitTargetPct/100)
	dd := initial * c.MaxDrawdownPct / 100
	c.DrawdownFloor = initial - dd
	if rules.DrawdownType == "trailing" {
		if hwm := num(a.Account.HighWaterMark); hwm > initial {
			c.DrawdownFloor = hwm - dd
		}
	}
	c.DayStart = balance - realizedToday
	// A share of the balance the day began at, which is how Propr's rulebook
	// sets it, not of the account's starting size: on a day that began under
	// the start, that showed more room than Propr allows, and a touch of the
	// real floor closes everything and ends the account for good.
	c.DailyFloor = c.DayStart - c.DayStart*c.MaxDailyLossPct/100
	return c
}

// currentRules is the phase the attempt is in.
func currentRules(a wireAttempt) (wirePhaseRules, bool) {
	phase := ""
	for _, p := range a.Phases {
		if p.AttemptPhaseID == a.CurrentPhaseID {
			phase = p.PhaseID
		}
	}
	for _, r := range a.Challenge.Phases {
		if r.PhaseID == phase {
			return r, true
		}
	}
	if len(a.Challenge.Phases) == 1 {
		return a.Challenge.Phases[0], true
	}
	return wirePhaseRules{}, false
}

func midnightUTC(now time.Time) time.Time {
	y, m, d := now.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}

// realizedSince is the profit closed since a time, after fees: what the cash
// balance has moved by. The balance minus this is where the day began, which
// is how Propr's own screen reads the daily loss (checked against it on
// 2026-11-30: two fees and an eight cent gain, $0.04 used of $150).
func (t *Trader) realizedSince(ctx context.Context, acct string, since time.Time) (float64, error) {
	cut := since.UnixMilli()
	sum := 0.0
	for offset := 0; offset < 2000; offset += pageRows {
		cctx, cancel := t.call(ctx)
		var resp page[wireTrade]
		err := t.api.do(cctx, "GET", fmt.Sprintf("/accounts/%s/trades?limit=%d&offset=%d", acct, pageRows, offset), nil, &resp)
		cancel()
		if err != nil {
			return 0, err
		}
		older := false
		for _, tr := range resp.Data {
			if ms(tr.ExecutedAt) < cut {
				older = true
				continue
			}
			sum += num(tr.RealizedPnl) - num(tr.Fee)
		}
		if older || len(resp.Data) < pageRows {
			break
		}
	}
	return math.Round(sum*1e6) / 1e6, nil
}
