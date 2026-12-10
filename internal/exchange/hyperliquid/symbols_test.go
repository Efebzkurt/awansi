package hyperliquid

import (
	"encoding/json"
	"math"
	"os"
	"path/filepath"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The tick follows the price: five significant figures, never finer than the
// size decimals allow, and never coarser than a whole number.
func TestTickFollowsTheSignificantFigureRule(t *testing.T) {
	for _, c := range []struct {
		name string
		px   float64
		sz   int
		want float64
	}{
		{"BTC in five figures ticks in dollars", 83650, 5, 1},
		{"BTC in six figures still ticks in dollars, whole numbers always pass", 123456, 5, 1},
		{"ETH in four figures ticks in dimes", 1900, 4, 0.1},
		{"SOL in three figures ticks in cents", 145.2, 2, 0.01},
		{"a sub-cent coin ticks in millionths", 0.004314, 0, 0.000001},
		{"the size decimals put a floor under the tick", 0.5, 4, 0.01},
		{"no mark yet falls back to the floor", 0, 2, 0.0001},
	} {
		got := TickFor(c.px, c.sz)
		if math.Abs(got-c.want) > c.want*1e-9 {
			t.Errorf("%s: TickFor(%v, %d) = %v, want %v", c.name, c.px, c.sz, got, c.want)
		}
	}
}

// k coins keep their lower case k on the wire and lose it nowhere else.
func TestSymbolsAreUpperCaseAndSettledInUSDC(t *testing.T) {
	if got := SymbolOf("BTC"); got != "BTCUSDC" {
		t.Errorf("BTC became %q", got)
	}
	if got := SymbolOf("kPEPE"); got != "KPEPEUSDC" {
		t.Errorf("kPEPE became %q", got)
	}
}

func capturedUniverse(t *testing.T) (meta, []assetCtx) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__metaAndAssetCtxs.json"))
	if err != nil {
		t.Skipf("listing not captured: %v", err)
	}
	var pair [2]jsonRaw
	if err := json.Unmarshal(raw, &pair); err != nil {
		t.Fatal(err)
	}
	var mt meta
	var ctxs []assetCtx
	if err := pair[0].decode(&mt); err != nil {
		t.Fatal(err)
	}
	if err := pair[1].decode(&ctxs); err != nil {
		t.Fatal(err)
	}
	return mt, ctxs
}

// Built from the real listing: delisted coins are gone, the asset id is the
// coin's slot in the full list, and the way back from a symbol to a coin keeps
// the k.
func TestTheListingIsReadFromTheCapturedAnswer(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	mk, tickers, err := buildUniverse(mt, ctxs, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	live := 0
	for _, a := range mt.Universe {
		if !a.IsDelisted {
			live++
		}
	}
	if len(mk) != live || len(tickers) != live {
		t.Fatalf("%d markets and %d tickers, want %d live listings", len(mk), len(tickers), live)
	}
	if _, ok := mk["MATICUSDC"]; ok {
		t.Error("a delisted coin is offered as a market")
	}

	btc := mk["BTCUSDC"]
	if btc.coin != "BTC" || btc.index != 0 {
		t.Errorf("BTC is %+v; its asset id is its slot in the listing, 0", btc)
	}
	if btc.inst.TickSize != 1 || btc.inst.StepSize != 0.00001 || btc.inst.MinNotional != 10 || btc.inst.Quote != "USDC" {
		t.Errorf("BTC instrument %+v", btc.inst)
	}
	pepe, ok := mk["KPEPEUSDC"]
	if !ok || pepe.coin != "kPEPE" {
		t.Errorf("kPEPE is %+v; the coin sent on the wire has to keep its lower case k", pepe)
	}
	for _, a := range mt.Universe {
		if a.IsDelisted {
			continue
		}
		if mk[SymbolOf(a.Name)].index == 0 && a.Name != "BTC" {
			t.Errorf("%s has asset id 0", a.Name)
		}
	}
}

// Ladders are stated by where each rung ends, and the last one never does.
func TestMarginTablesBecomeLadders(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	mk, _, err := buildUniverse(mt, ctxs, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	btc := mk["BTCUSDC"].tiers
	if len(btc) != 2 {
		t.Fatalf("BTC ladder %+v, want the two rungs of table 56", btc)
	}
	if btc[0].MaxLeverage != 40 || btc[0].MaxNotional != 150_000_000 {
		t.Errorf("first rung %+v, want 40x up to 150M", btc[0])
	}
	if btc[1].MaxLeverage != 20 || btc[1].MaxNotional != math.MaxFloat64 {
		t.Errorf("last rung %+v, want 20x with no ceiling", btc[1])
	}
	if btc[0].MaintMarginRate != 1.0/80 || btc[1].MaintMarginRate != 1.0/40 {
		t.Errorf("maintenance rates %v and %v, want half the initial margin", btc[0].MaintMarginRate, btc[1].MaintMarginRate)
	}
	// Continuous at the floor: both rungs ask the same margin at 150M.
	at := 150_000_000.0
	lo := at*btc[0].MaintMarginRate - btc[0].MaintAmount
	hi := at*btc[1].MaintMarginRate - btc[1].MaintAmount
	if math.Abs(lo-hi) > 1e-3 {
		t.Errorf("maintenance jumps at the rung boundary: %v then %v", lo, hi)
	}
	if domain.CeilingOf(btc) != 40 {
		t.Errorf("ceiling %d, want 40", domain.CeilingOf(btc))
	}
}

// Most markets name a table under fifty, which the listing never spells out:
// it is one rung at that leverage. Read as no ladder at all, every one of them
// had no liquidation estimate on the ticket and none in the margin dialog.
func TestSmallTableIDsAreOneRung(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	mk, _, err := buildUniverse(mt, ctxs, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	n := 0
	for _, a := range mt.Universe {
		if a.IsDelisted || a.MarginTable <= 0 || a.MarginTable >= 50 {
			continue
		}
		n++
		tiers := mk[SymbolOf(a.Name)].tiers
		if len(tiers) != 1 {
			t.Fatalf("%s on table %d has ladder %+v, want one rung", a.Name, a.MarginTable, tiers)
		}
		r := tiers[0]
		if r.MaxLeverage != a.MarginTable || r.MaxNotional != math.MaxFloat64 ||
			r.MaintMarginRate != 1/(2*float64(a.MarginTable)) || r.MaintAmount != 0 {
			t.Errorf("%s rung %+v", a.Name, r)
		}
	}
	if n == 0 {
		t.Skip("the capture has no market on a small table")
	}
}

// A listing whose two halves disagree in length is refused rather than read
// with every context shifted onto the wrong coin.
func TestAListingWithMismatchedHalvesIsRefused(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	if _, _, err := buildUniverse(mt, ctxs[1:], "", 0); err == nil {
		t.Fatal("contexts one short were paired with the listing anyway")
	}
}

// The day's move is read the way Hyperliquid's own app reads it, mark minus
// prevDayPx, while the price stays the mid. These are the venue's numbers for
// BTC on 2026-12-07, when the app said +3,024 and +6.74%; the mid would have
// said +3,026.5 and +6.750%.
func TestTheDaysMoveIsTheMarksAsTheVenueShowsIt(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	ctxs[0].PrevDayPx, ctxs[0].MidPx, ctxs[0].MarkPx = "44838", "47864.5", "47862"
	_, tickers, err := buildUniverse(mt, ctxs, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	for _, tk := range tickers {
		if tk.Symbol != "BTCUSDC" {
			continue
		}
		if tk.Last != 47864.5 {
			t.Errorf("last %v, want the mid 47864.5", tk.Last)
		}
		if math.Abs(tk.Change-3024) > 1e-9 || math.Abs(tk.ChangePct-6.7443) > 1e-4 {
			t.Errorf("change %v (%v%%), want the venue's +3024 (+6.744%%)", tk.Change, tk.ChangePct)
		}
		return
	}
	t.Fatal("no BTC ticker")
}
