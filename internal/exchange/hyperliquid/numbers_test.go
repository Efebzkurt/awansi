package hyperliquid

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

// Every price and size in the goldens is written as Hyperliquid accepted it
// while this terminal sent through ccxt: thousands of cases over every listed
// market's size decimals, from a ten-thousandth of a cent to six figures, with
// the exact halves where rounding direction shows.
func TestRoundingMatchesTheGoldens(t *testing.T) {
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__rounding.json"))
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Px    float64 `json:"px"`
		SzDec int     `json:"szDecimals"`
		Price string  `json:"price"`
		Sz    float64 `json:"sz"`
		Size  string  `json:"size"`
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	if len(cases) == 0 {
		t.Fatal("no goldens")
	}
	for _, c := range cases {
		if got := PriceWire(c.Px, c.SzDec); got != c.Price {
			t.Errorf("price %v at %d size decimals: %q, want %q", c.Px, c.SzDec, got, c.Price)
		}
		if got := SizeWire(c.Sz, c.SzDec); got != c.Size {
			t.Errorf("size %v at %d size decimals: %q, want %q", c.Sz, c.SzDec, got, c.Size)
		}
	}
}

// A market order's limit is its reference moved five percent against the
// trader, at five figures.
func TestSlippedPrice(t *testing.T) {
	for _, c := range []struct {
		ref   float64
		buy   bool
		szDec int
		want  string
	}{
		{83010, true, 5, "87161"},  // 87160.5, up at the half
		{83000, false, 5, "78850"}, // the bid moved five percent down
		{95000, false, 5, "90250"}, // a long's position target, sold
		{0.081234, true, 0, "0.085296"},
	} {
		if got := SlippedPriceWire(c.ref, c.buy, c.szDec); got != c.want {
			t.Errorf("%v buy=%v: %q, want %q", c.ref, c.buy, got, c.want)
		}
	}
}
