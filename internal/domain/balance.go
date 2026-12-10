package domain

import (
	"strings"
)

// Balance is one margin asset's row on one venue.
//
// The venue is not on it because it never travels alone: these hang off a
// VenueBalance that already says which exchange answered.
type Balance struct {
	Asset string  `json:"asset"`
	Free  float64 `json:"free"`
	Used  float64 `json:"used"`
	Total float64 `json:"total"`
}

// VenueBalance is a venue's account equity, normalised for the header.
//
// Equity rather than free margin, because that is what "my balance" means to
// somebody with a position open. Free is carried alongside because it is what
// bounds the next order.
//
// Asset, Equity and Free are the headline figures, the settle asset's own row,
// and they are what a client that knows nothing about the rest of this struct
// reads. Assets carries the whole sheet, so the browser can answer "how much
// is available" per symbol without a round trip.
type VenueBalance struct {
	Venue  Venue   `json:"venue"`
	Asset  string  `json:"asset"`
	Equity float64 `json:"equity"`
	Free   float64 `json:"free"`
	// Assets is every margin asset the venue reported holding something in.
	//
	// An asset that is absent from a sheet is an asset with nothing in it.
	// Venues do not list a currency the account has never touched, and reading
	// absent as "unknown" rather than as zero is how a ticket ends up offering
	// to size against money that is not there.
	//
	// No omitempty, and that is the field's whole point. A nil slice marshals
	// to null and an empty one to [], and those are different claims: null is
	// "no sheet has been read", which shows a dash, and [] is "the venue
	// answered and the account is empty", which shows zero. Collapsed into one,
	// a fresh page shows 0.00 available for a second before the first frame
	// lands, which is the one lie this terminal refuses to tell about money.
	//
	// Treat a published sheet as immutable. It is shared by every reader of the
	// snapshot and by the session's coalescing copy, across goroutines, and it
	// is safe because each one is built fresh and never edited in place.
	Assets []Balance `json:"assets"`
	// FreeKnown separates "nothing is available" from "this frame did not say".
	//
	// Necessary because a reading that was not told the available figure
	// reads as a flat zero unless something asks, and a socket frame that does
	// not carry one would otherwise wipe the one the last poll established.
	FreeKnown bool `json:"free_known,omitempty"`
	// Stale marks a figure that could not be refreshed. Shown as the last known
	// number with a mark rather than hidden: a blank where a balance was is
	// read as zero, and zero is a much more alarming lie than "a minute old".
	Stale bool   `json:"stale,omitempty"`
	Error string `json:"error,omitempty"`
	AtMS  int64  `json:"at_ms"`

	// Dexes is each of the venue's sub-exchanges as its own purse, the main
	// list under "". Hyperliquid's builder exchanges (xyz) keep their own
	// margin: on a manual account an xyz order draws on what was moved into
	// xyz, not on the main balance. Null where the venue has no such split or
	// it has not been read, the same rule as Assets.
	Dexes []DexBalance `json:"dexes"`
	// Shared is true when every sub-exchange draws on one balance, as on a
	// unified Hyperliquid account, and nothing needs moving between them.
	Shared bool `json:"shared,omitempty"`
}

// DexBalance is one sub-exchange's purse: what it is worth and what an order
// on it can draw on.
type DexBalance struct {
	Dex    string  `json:"dex"`
	Equity float64 `json:"equity"`
	Free   float64 `json:"free"`
}

// FreeOn is the margin an order on a market of this sub-exchange can draw on.
// The main list, an unread split, or an exchange the sheet does not name is
// FreeFor's answer: the server must not refuse on a figure nobody read.
func (b VenueBalance) FreeOn(quote, dex string) float64 {
	if dex == "" || b.Dexes == nil {
		return b.FreeFor(quote)
	}
	for _, d := range b.Dexes {
		if d.Dex == dex {
			return d.Free
		}
	}
	// Read, and the exchange is not in it: nothing has ever been moved there.
	return 0
}

// EquityOn is FreeOn's question for a size given as a share of the account.
func (b VenueBalance) EquityOn(quote, dex string) float64 {
	if dex == "" || b.Dexes == nil {
		return b.EquityFor(quote)
	}
	for _, d := range b.Dexes {
		if d.Dex == dex {
			return d.Equity
		}
	}
	return 0
}

// FreeFor is the margin an order in this quote asset can actually draw on.
//
// The rule the order ticket sizes by and the rule the server bounds by, written
// once so the two cannot drift apart. The browser holds a mirror of it, and the
// one deliberate difference is what they do with an unread sheet: this returns
// the settle asset's figure, because the server must not invent a refusal out
// of a number nobody has read and the venue is still the gate behind it, while
// the browser shows a dash, because it has to draw something and a figure it
// does not know is worse than no figure.
func (b VenueBalance) FreeFor(quote string) float64 {
	if b.Assets == nil {
		return b.Free
	}
	if row, ok := b.assetRow(quote); ok {
		return row.Free
	}
	// Read and absent. The venue does not list a currency the account has
	// never held, so this is zero available rather than an open question.
	return 0
}

// EquityFor is the same question for a size given as a percentage of the
// account rather than as a notional.
func (b VenueBalance) EquityFor(quote string) float64 {
	if b.Assets == nil {
		return b.Equity
	}
	if row, ok := b.assetRow(quote); ok {
		return row.Total
	}
	return 0
}

func (b VenueBalance) assetRow(quote string) (Balance, bool) {
	want := strings.ToUpper(quote)
	for _, row := range b.Assets {
		if row.Asset == want {
			return row, true
		}
	}
	return Balance{}, false
}

// DollarAssets are the collateral assets worth a dollar each, near enough to
// add up without a rate.
//
// An allow list rather than a guess, and it is short on purpose. A header that
// added half a BTC to a dollar total as 0.5 would be wrong by tens of
// thousands, which is the worst kind of wrong a figure about somebody's money
// can be.
//
// An asset missing from here is left out of the dollar total rather than
// assumed to be a dollar. It still gets its own row, in its own units, which is
// the honest way to show money nobody has valued.
var DollarAssets = map[string]bool{
	"USDT": true, "USDC": true, "USD1": true,
	"BUSD": true, "FDUSD": true, "TUSD": true, "USDP": true, "DAI": true,
}

// Worth is everything this venue holds that can be stated in dollars.
//
// The sum of the dollar collateral rows rather than the settle asset's line,
// because an account with half its margin in USDC has that money too and a
// header leaving it out understates the account.
//
// Summed without a rate, which is why the sum is restricted to the assets that
// are a dollar. See DollarAssets for what that leaves out and why.
func (b VenueBalance) Worth() float64 {
	if b.Assets == nil {
		return b.Equity
	}
	var sum float64
	for _, row := range b.Assets {
		if DollarAssets[row.Asset] {
			sum += row.Total
		}
	}
	return sum
}

// CarryForward fills in what this reading did not report from the one before it.
//
// A venue's private socket and its polled account do not answer the same
// questions. Taking a frame that says nothing about what is available
// wholesale replaced a known figure with a zero until the next poll came
// round. The reading is newer; that does not make it more complete.
//
// Equity, Stale, Error and AtMS always take the newer frame. Those are what
// every frame does report, and holding an old one would be the opposite bug.
func (b VenueBalance) CarryForward(prev VenueBalance) VenueBalance {
	if !b.FreeKnown && prev.FreeKnown {
		b.Free, b.FreeKnown = prev.Free, true
	}
	if b.Assets == nil {
		b.Assets = prev.Assets
	}
	// The same for the split by exchange: a frame that did not read it keeps
	// the last one, so an xyz ticket is not sized against the main purse for
	// the moments before the next full read.
	if b.Dexes == nil {
		b.Dexes, b.Shared = prev.Dexes, prev.Shared
	}
	if b.Asset == "" {
		b.Asset = prev.Asset
	}
	return b
}
