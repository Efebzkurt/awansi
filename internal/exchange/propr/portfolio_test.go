package propr

import (
	"testing"
	"time"
)

// A $5,000 account, two round trips closed: -0.05454 less 0.053867 in fees,
// and 0.01632 less 0.053901. Cash now 4999.854012, nothing open.
func TestPortfolioFromProprsTrades(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	trs := []wireTrade{
		{RealizedPnl: "-0.05454", Fee: "0.026921", ExecutedAt: "2026-12-02T10:00:00Z"},
		{RealizedPnl: "0", Fee: "0.026946", ExecutedAt: "2026-12-02T09:00:00Z"},
		{RealizedPnl: "0.01632", Fee: "0.026954", ExecutedAt: "2026-11-30T21:28:54Z"},
		{RealizedPnl: "0", Fee: "0.026947", ExecutedAt: "2026-11-30T21:28:20Z"},
	}
	got := portfolioFrom(4999.854012, 4999.854012, trs, now)

	all := got["all"]
	// From the first trade, at the $5,000 it started with.
	if all.Value[0].Amount != "5000" || all.PnL[0].Amount != "0" {
		t.Fatalf("all starts at %+v / %+v", all.Value[0], all.PnL[0])
	}
	last := all.PnL[len(all.PnL)-1]
	if last.MS != now.UnixMilli() || last.Amount != "-0.145988" {
		t.Fatalf("all ends at %+v", last)
	}

	// The day begins with the two November trades already closed, and moves
	// by the two of today.
	day := got["day"]
	if len(day.PnL) != 4 {
		t.Fatalf("day has %d points: %+v", len(day.PnL), day.PnL)
	}
	if day.PnL[0].MS != now.Add(-24*time.Hour).UnixMilli() || day.PnL[0].Amount != "-0.037581" {
		t.Fatalf("day starts at %+v", day.PnL[0])
	}
}

// Open profit is in the last point and nowhere before it.
func TestPortfolioEndsAtEquity(t *testing.T) {
	now := time.Date(2026, 12, 2, 12, 0, 0, 0, time.UTC)
	got := portfolioFrom(5000, 5012.5, nil, now)["week"]
	if n := len(got.PnL); n != 2 || got.PnL[0].Amount != "0" || got.PnL[1].Amount != "12.5" {
		t.Fatalf("week %+v", got.PnL)
	}
}
