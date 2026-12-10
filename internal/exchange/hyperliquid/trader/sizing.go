package trader

import (
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// amount is a size in base units rounded the venue's way, which is what the
// order actually carries. Hyperliquid sizes in the base, so there is no unit to
// convert.
func (t *Trader) amount(m market, qty float64) float64 {
	return hyperliquid.WireFloat(hyperliquid.SizeWire(qty, m.szDecimals))
}

// price is a price rounded the venue's way. Ours bounds what the UI offers;
// this is what the exchange will accept.
func (t *Trader) price(m market, px float64) float64 {
	return hyperliquid.WireFloat(hyperliquid.PriceWire(px, m.szDecimals))
}
