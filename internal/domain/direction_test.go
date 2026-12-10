package domain

import "testing"

// What a trade did to the position, in the words Hyperliquid's own history
// uses: open or close, long or short. Hyperliquid states it only in hedge mode,
// through the position side; in one-way mode a trade closed something when it
// realised a profit or a loss, or when its order could only reduce.
func TestTradeDirection(t *testing.T) {
	cases := []struct {
		name         string
		side         Side
		positionSide string
		pnl          string
		reduces      bool
		want         string
	}{
		{"hedge buy on the long", Buy, "LONG", "0", false, DirOpenLong},
		{"hedge sell on the long", Sell, "LONG", "1.2", false, DirCloseLong},
		{"hedge sell on the short", Sell, "SHORT", "0", false, DirOpenShort},
		{"hedge buy on the short", Buy, "SHORT", "-0.4", false, DirCloseShort},
		{"one-way buy that realised nothing", Buy, "BOTH", "0", false, DirOpenLong},
		{"one-way sell that realised nothing", Sell, "BOTH", "0.00000000", false, DirOpenShort},
		{"one-way sell that realised a profit", Sell, "BOTH", "0.0256", false, DirCloseLong},
		{"one-way buy that realised a loss", Buy, "BOTH", "-0.0021", false, DirCloseShort},
		{"a close at the entry price, on a reduce-only order", Sell, "BOTH", "0", true, DirCloseLong},
		{"no position side and no pnl", Buy, "", "", false, DirOpenLong},
	}
	for _, c := range cases {
		if got := TradeDirection(c.side, c.positionSide, c.pnl, c.reduces); got != c.want {
			t.Errorf("%s: %q, want %q", c.name, got, c.want)
		}
	}
}
