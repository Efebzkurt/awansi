package domain

import "testing"

// The rule the order ticket sizes by, and the reason there is a rule at all.
//
// A venue used to be one balance because a venue was one currency. A market
// margins out of its own quote asset, so "how much is available" depends on
// which market is on screen, and the three answers this has to keep
// apart are "that much", "none of it" and "nobody has asked yet".
func TestFreeForAnswersPerQuoteAsset(t *testing.T) {
	walled := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Equity: 27, Free: 27, FreeKnown: true,
		Assets: []Balance{{Asset: "USDT", Free: 27, Total: 27}},
	}

	if got := walled.FreeFor("USDT"); got != 27 {
		t.Fatalf("USDT free %v, want 27", got)
	}
	// The case the whole change is about. A venue does not carry a row for a
	// currency the account has never held, so absent from a sheet that did
	// arrive is zero available, not an open question.
	if got := walled.FreeFor("USDC"); got != 0 {
		t.Fatalf("USDC free %v on an account holding none, want 0", got)
	}
	// Case folded, because the quote asset arrives from an instrument list and
	// the sheet from a balance payload, and nothing guarantees they agree.
	if got := walled.FreeFor("usdt"); got != 27 {
		t.Fatalf("lower-cased USDT free %v, want 27", got)
	}
}

func TestFreeForFallsBackWhileNoSheetHasBeenRead(t *testing.T) {
	// Assets nil, which is a balance nobody has itemised rather than an empty
	// account. The server answers the settle asset's figure here on purpose: it
	// must not invent a refusal out of a number nobody has read, and the venue
	// is still the gate behind it.
	unread := VenueBalance{Venue: Hyperliquid, Asset: "USDT", Equity: 500, Free: 400, FreeKnown: true}

	if got := unread.FreeFor("USDT"); got != 400 {
		t.Fatalf("free %v, want the headline 400", got)
	}
	if got := unread.FreeFor("USDC"); got != 400 {
		t.Fatalf("free %v, want the headline 400 rather than a refusal", got)
	}
	if got := unread.EquityFor("USDC"); got != 500 {
		t.Fatalf("equity %v, want the headline 500", got)
	}
}

func TestWorthAddsUpTheDollarCollateral(t *testing.T) {
	b := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Equity: 27,
		Assets: []Balance{
			{Asset: "USDC", Total: 5},
			{Asset: "USDT", Total: 27},
		},
	}
	// The settle asset's line alone would understate an account holding part of
	// its margin in USDC, which is the header bug this closes.
	if got := b.Worth(); got != 32 {
		t.Fatalf("worth %v, want 32", got)
	}

	unread := VenueBalance{Venue: Hyperliquid, Equity: 500}
	if got := unread.Worth(); got != 500 {
		t.Fatalf("worth %v on an unitemised balance, want the headline 500", got)
	}

}

// A stream frame must not wipe what the poll established.
//
// A socket frame may say nothing about what is available. Taken wholesale, every fill left the
// ticket reading zero available until the next reconcile pass came round.
func TestCarryForwardKeepsWhatTheNewFrameDidNotSay(t *testing.T) {
	polled := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Equity: 27, Free: 27, FreeKnown: true,
		Assets: []Balance{{Asset: "USDT", Free: 27, Total: 27}},
		AtMS:   1000,
	}
	// What a socket frame looks like: an equity figure, no available figure and
	// no sheet.
	streamed := VenueBalance{Venue: Hyperliquid, Asset: "USDT", Equity: 25, AtMS: 2000}

	got := streamed.CarryForward(polled)

	if got.Equity != 25 || got.AtMS != 2000 {
		t.Fatalf("equity %v at %d, want the newer 25 at 2000", got.Equity, got.AtMS)
	}
	if got.Free != 27 || !got.FreeKnown {
		t.Fatalf("free %v known=%v, want the held 27", got.Free, got.FreeKnown)
	}
	if len(got.Assets) != 1 || got.Assets[0].Asset != "USDT" {
		t.Fatalf("sheet %+v, want the held one", got.Assets)
	}
}

func TestCarryForwardPrefersWhatTheNewFrameDidSay(t *testing.T) {
	old := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Free: 27, FreeKnown: true,
		Assets: []Balance{{Asset: "USDT", Free: 27, Total: 27}},
	}
	// A poll, which answers both questions. Nothing here may come from the
	// older reading, including an empty sheet: an account that just moved its
	// last USDC out has a sheet without a USDC row, and holding the old one
	// would keep showing money that is gone.
	fresh := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Free: 4, FreeKnown: true,
		Assets: []Balance{},
	}

	got := fresh.CarryForward(old)

	if got.Free != 4 {
		t.Fatalf("free %v, want the newer 4", got.Free)
	}
	if got.Assets == nil || len(got.Assets) != 0 {
		t.Fatalf("sheet %+v, want the newer empty one", got.Assets)
	}
	if got.FreeFor("USDT") != 0 {
		t.Fatalf("USDT free %v, want 0 from the newer sheet", got.FreeFor("USDT"))
	}
}

// Not every collateral asset is a dollar, and the total says dollars.
//
// ETHBTC is a live PERPETUAL on Hyperliquid USD-M margined in BTC, and BTCU is
// margined in a token called U, so an account trading either holds collateral
// this code cannot value. Adding half a BTC to a dollar total as 0.5 would be
// wrong by tens of thousands; leaving it out understates by an amount the row
// beside it states exactly.
func TestWorthLeavesOutWhatItCannotValue(t *testing.T) {
	b := VenueBalance{
		Venue: Hyperliquid, Asset: "USDT", Equity: 27,
		Assets: []Balance{
			{Asset: "BTC", Total: 0.5},
			{Asset: "U", Total: 1200},
			{Asset: "USDC", Total: 5},
			{Asset: "USDT", Total: 27},
		},
	}
	if got := b.Worth(); got != 32 {
		t.Fatalf("worth %v, want 32 from the dollar rows alone", got)
	}

	// The rows themselves are untouched: the ticket still sizes an ETHBTC order
	// against the BTC line, because that is the balance the venue draws on.
	if got := b.FreeFor("BTC"); got != 0 {
		t.Fatalf("BTC free %v, want 0 with nothing free on that row", got)
	}
	withFree := b
	withFree.Assets = []Balance{{Asset: "BTC", Free: 0.4, Total: 0.5}}
	if got := withFree.FreeFor("BTC"); got != 0.4 {
		t.Fatalf("BTC free %v, want 0.4: a per-asset figure needs no rate", got)
	}
}

// The split by exchange is kept through a frame that did not read it, and a
// builder exchange's order draws on its own purse.
func TestCarryForwardKeepsTheSplitByExchange(t *testing.T) {
	polled := VenueBalance{
		Free: 80, FreeKnown: true, Assets: []Balance{{Asset: "USDC", Free: 80}},
		Dexes: []DexBalance{{Dex: "", Equity: 100, Free: 80}, {Dex: "xyz", Equity: 30, Free: 20}},
	}
	streamed := VenueBalance{Equity: 131}
	got := streamed.CarryForward(polled)
	if got.FreeOn("USDC", "xyz") != 20 || got.FreeOn("USDC", "") != 80 {
		t.Errorf("split after a frame without it: %+v", got.Dexes)
	}
	if (VenueBalance{Free: 5}).FreeOn("USDC", "xyz") != 5 {
		t.Error("an unread split must fall back to the headline, not refuse on a zero")
	}
}
