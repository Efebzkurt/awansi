package hyperliquid

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func capturedXYZ(t *testing.T) (meta, []assetCtx, int) {
	t.Helper()
	raw, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__metaAndAssetCtxs_xyz.json"))
	if err != nil {
		t.Skipf("xyz listing not captured: %v", err)
	}
	dexes, err := os.ReadFile(filepath.Join("..", "testdata", "hyperliquid__perpDexs.json"))
	if err != nil {
		t.Skipf("perpDexs not captured: %v", err)
	}
	idx, ok, err := DexIndex(dexes, XYZ)
	if err != nil || !ok {
		t.Fatalf("xyz is not in the captured perpDexs: %v", err)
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
	return mt, ctxs, idx
}

// The venue's own rule: a builder exchange's markets are numbered from
// 100000, ten thousand apart per exchange. An order naming xyz:TSLA by its
// slot alone would trade the main list's second coin, ETH.
func TestBuilderMarketsAreNumberedPastTheMainList(t *testing.T) {
	if AssetID(0, 7) != 7 {
		t.Error("a main list market is its slot")
	}
	if got := AssetID(1, 1); got != 110001 {
		t.Errorf("the second market of the first builder exchange is %d, want 110001", got)
	}
	if got := AssetID(3, 0); got != 130000 {
		t.Errorf("got %d, want 130000", got)
	}
}

func TestPerpDexsPlacesEachExchange(t *testing.T) {
	raw := []byte(`[null,{"name":"xyz"},{"name":"flx"}]`)
	for _, c := range []struct {
		name string
		want int
		ok   bool
	}{{"", 0, true}, {"xyz", 1, true}, {"flx", 2, true}, {"nope", 0, false}} {
		got, ok, err := DexIndex(raw, c.name)
		if err != nil || got != c.want || ok != c.ok {
			t.Errorf("%q placed at %d (%v, %v), want %d (%v)", c.name, got, ok, err, c.want, c.ok)
		}
	}
}

// Read from the real xyz listing: the symbol keeps the exchange in front, the
// base is the bare ticker, the asset number is offset, the margin rules ride
// along and the class table names what it is.
func TestTheXYZListingIsReadFromTheCapturedAnswer(t *testing.T) {
	mt, ctxs, idx := capturedXYZ(t)
	mk, tickers, err := buildUniverse(mt, ctxs, XYZ, idx)
	if err != nil {
		t.Fatal(err)
	}
	if len(mk) == 0 || len(tickers) != len(mk) {
		t.Fatalf("%d markets and %d tickers", len(mk), len(tickers))
	}
	slot := -1
	for i, a := range mt.Universe {
		if a.Name == "xyz:TSLA" {
			slot = i
		}
	}
	tsla, ok := mk["XYZ:TSLAUSDC"]
	if !ok || slot < 0 {
		t.Fatalf("TSLA is not listed as XYZ:TSLAUSDC: %v", keys(mk))
	}
	if tsla.coin != "xyz:TSLA" || tsla.dex != XYZ || tsla.index != AssetID(idx, slot) {
		t.Errorf("TSLA is %+v; it goes on the wire as xyz:TSLA under asset %d", tsla, AssetID(idx, slot))
	}
	in := tsla.inst
	if in.Base != "TSLA" || in.Quote != "USDC" || in.Dex != XYZ || in.Class != ClassStock {
		t.Errorf("TSLA instrument %+v", in)
	}
	for sym, m := range mk {
		if !strings.HasPrefix(string(sym), "XYZ:") || strings.Contains(m.inst.Base, ":") {
			t.Errorf("%s has base %q", sym, m.inst.Base)
		}
		if m.index < 100000 {
			t.Errorf("%s has the main list's number %d", sym, m.index)
		}
	}
	// Most xyz markets refuse cross margin; the listing says so per market.
	iso := 0
	for _, a := range mt.Universe {
		if a.IsDelisted || a.MarginMode != "noCross" {
			continue
		}
		iso++
		if !mk[SymbolOf(a.Name)].inst.OnlyIsolated {
			t.Errorf("%s is noCross and offered cross", a.Name)
		}
		if mk[SymbolOf(a.Name)].inst.StrictIsolated {
			t.Errorf("%s is noCross, which lets margin be taken out", a.Name)
		}
	}
	if iso == 0 {
		t.Skip("the capture has no isolated-only market")
	}
}

// Every market the xyz exchange has listed is filed. A new listing fails here
// rather than reaching the picker as "other" with nobody noticing.
func TestEveryXYZMarketHasAClass(t *testing.T) {
	mt, _, _ := capturedXYZ(t)
	for _, a := range mt.Universe {
		if _, ok := classOf(XYZ, a.Name); !ok {
			t.Errorf("%s is not in xyzClasses; file it under a class in classes.go", a.Name)
		}
	}
}

// An xyz market carries trade.xyz's name for it. Read off the docs rather
// than the ticker: xyz:ANT went out to every picker as Ant Group once, and it
// is Anthropic. The docs' WTIOIL is the wire's CL.
func TestXYZMarketsCarryTradeXYZsName(t *testing.T) {
	mt, ctxs, idx := capturedXYZ(t)
	mk, _, err := buildUniverse(mt, ctxs, XYZ, idx)
	if err != nil {
		t.Fatal(err)
	}
	for sym, want := range map[domain.Symbol]string{
		"XYZ:TSLAUSDC":  "Tesla",
		"XYZ:GOLDUSDC":  "Gold",
		"XYZ:SP500USDC": "S&P 500",
		"XYZ:CLUSDC":    "WTI Crude Oil",
	} {
		m, ok := mk[sym]
		if !ok {
			t.Errorf("%s is not in the capture", sym)
			continue
		}
		if m.inst.Name != want {
			t.Errorf("%s is named %q, want %q", sym, m.inst.Name, want)
		}
	}
	if got := nameOf(XYZ, "xyz:ANT"); got != "Anthropic" {
		t.Errorf("xyz:ANT is named %q, want Anthropic", got)
	}
	// Not in the docs under any name but its ticker, so left as it was.
	if got := nameOf(XYZ, "xyz:XYZ100"); got != "" {
		t.Errorf("xyz:XYZ100 is named %q, which the docs never said", got)
	}
}

// Every named market is one the xyz table has filed, so a name keyed by a
// mistyped coin fails here rather than never matching anything.
func TestEveryXYZNameIsAFiledMarket(t *testing.T) {
	for coin := range xyzNames {
		if _, ok := xyzClasses[coin]; !ok {
			t.Errorf("xyzNames has %s, which xyzClasses has never filed", coin)
		}
	}
}

// The main list is crypto, named by its ticker.
func TestMainListMarketsAreCrypto(t *testing.T) {
	mt, ctxs := capturedUniverse(t)
	mk, _, err := buildUniverse(mt, ctxs, "", 0)
	if err != nil {
		t.Fatal(err)
	}
	btc := mk["BTCUSDC"].inst
	if btc.Class != ClassCrypto || btc.Dex != "" || btc.Name != "" {
		t.Errorf("BTC instrument %+v", btc)
	}
}

// Both lists are served together, and the crypto markets are served when the
// builder exchange cannot be read.
func TestTheUniverseJoinsBothListsAndSurvivesTheBuilderFailing(t *testing.T) {
	m, f := newFake(t)
	ins, err := m.Instruments(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	have := map[string]bool{}
	for _, in := range ins {
		have[string(in.Symbol)] = true
	}
	if !have["BTCUSDC"] || !have["XYZ:TSLAUSDC"] {
		t.Fatalf("the universe lacks BTC or TSLA: %d instruments", len(ins))
	}
	mk, err := m.coin(context.Background(), "xyz:tslausdc")
	if err != nil || mk.coin != "xyz:TSLA" {
		t.Errorf("a lower case symbol resolves to %+v, %v", mk, err)
	}

	m2, f2 := newFake(t)
	f2.handlers["perpDexs"] = func(map[string]any) any { return "boom" }
	ins, err = m2.Instruments(context.Background())
	if err != nil {
		t.Fatalf("a builder exchange that cannot be read took the main list with it: %v", err)
	}
	for _, in := range ins {
		if in.Dex != "" {
			t.Fatalf("%s listed although its exchange was not placed", in.Symbol)
		}
	}
	if len(ins) == 0 {
		t.Fatal("no markets")
	}
	_ = f
}

func keys(mk map[domain.Symbol]market) []string {
	out := make([]string, 0, len(mk))
	for s := range mk {
		out = append(out, string(s))
	}
	return out
}
