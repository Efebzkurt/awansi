package hyperliquid

import (
	"encoding/json"
	"fmt"
	"strings"
)

// Builder exchanges.
//
// Hyperliquid runs one list of perpetuals of its own, the crypto this terminal
// started with, and lets others deploy lists beside it (HIP-3). Each such
// exchange has a short name, its own markets, and its own clearinghouse: a
// position on xyz:TSLA sits in xyz's account, margined by what is in xyz's
// account, and the main account's balance does not see it unless the account
// is unified. On the wire the differences are few and exact:
//
//   - Coins carry the exchange's name in front, "xyz:TSLA". Every channel that
//     takes a coin takes that string as it is: candles, books, trades, funding.
//   - The listing, the account state and the open orders are per exchange, and
//     are asked for with "dex":"xyz". Fills and order updates are not.
//   - An order names a market by an asset number offset by the exchange's
//     place in perpDexs, see AssetID.
//
// The terminal serves one builder exchange, xyz, which lists stocks, indices,
// commodities and currencies. Others list few markets or none that trade.

// XYZ is the builder exchange this terminal lists beside the main one.
const XYZ = "xyz"

// Dexes is every perpetuals list this terminal reads, the main one first under
// the empty name the venue gives it.
var Dexes = []string{"", XYZ}

// AssetID is the number an order calls a market by: its slot in the main list,
// or for a builder exchange 100000 plus ten thousand per place the exchange
// holds in perpDexs, plus its slot in that exchange's list.
func AssetID(dexIndex, slot int) int {
	if dexIndex == 0 {
		return slot
	}
	return 100000 + dexIndex*10000 + slot
}

// DexIndex is where perpDexs lists the named exchange. The main list is the
// null at place zero. False when the venue does not list the exchange, which
// on the testnet is the usual case.
func DexIndex(raw []byte, name string) (int, bool, error) {
	if name == "" {
		return 0, true, nil
	}
	var list []*struct {
		Name string `json:"name"`
	}
	if err := json.Unmarshal(raw, &list); err != nil {
		return 0, false, fmt.Errorf("hyperliquid perpDexs: %w", err)
	}
	for i, d := range list {
		if d != nil && d.Name == name {
			return i, true, nil
		}
	}
	return 0, false, nil
}

// DexOf is the exchange a coin trades on, "" for the main list.
func DexOf(coin string) string {
	if i := strings.IndexByte(coin, ':'); i > 0 {
		return coin[:i]
	}
	return ""
}
