package trader

import (
	"context"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func withSetting(f *fakeHL, mode string, lev int) *int {
	reads := 0
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] != "activeAssetData" {
			return nil, false
		}
		reads++
		return map[string]any{"user": req["user"], "coin": req["coin"],
			"leverage": map[string]any{"type": mode, "value": lev}}, true
	}
	f.onAction = func(map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "default"}}
	}
	return &reads
}

// Changing leverage on an isolated market leaves it isolated. Sent with the
// mode left to a default it would have gone out as cross, and the market would
// have changed mode under a position nobody asked to move.
func TestHyperliquidLeverageKeepsTheMarginMode(t *testing.T) {
	f := newFakeHL(t)
	reads := withSetting(f, "isolated", 5)
	tr := newHLTrader(t)
	ctx := context.Background()

	if err := tr.SetLeverage(ctx, "BTCUSDC", 10); err != nil {
		t.Fatal(err)
	}
	ups := f.actionsOf("updateLeverage")
	if len(ups) != 1 {
		t.Fatalf("%d leverage updates, want 1", len(ups))
	}
	if ups[0]["isCross"] != false || ups[0]["leverage"] != float64(10) || ups[0]["asset"] != float64(0) {
		t.Errorf("update %s: want isolated at 10x on asset 0", dump(ups[0]))
	}
	if ups[0]["isCross"] == nil {
		t.Error("the update did not say which mode")
	}

	// Asked again for what it already is, nothing is sent and nothing read.
	if err := tr.SetLeverage(ctx, "BTCUSDC", 10); err != nil {
		t.Fatal(err)
	}
	if n := len(f.actionsOf("updateLeverage")); n != 1 || *reads != 1 {
		t.Errorf("%d updates and %d reads after asking for the same leverage twice", n, *reads)
	}
}

// A market with nothing open is read from the venue when asked for, and from
// then on is one of the markets the account's settings name. Learned only
// from positions, a flat market had no mode, and its control was not drawn.
func TestHyperliquidReadsAFlatMarketsSetting(t *testing.T) {
	f := newFakeHL(t)
	reads := withSetting(f, "isolated", 7)
	tr := newHLTrader(t)
	ctx := context.Background()

	got, err := tr.MarketSetting(ctx, "ETHUSDC")
	if err != nil {
		t.Fatal(err)
	}
	if got.MarginMode != domain.MarginIsolated || got.Leverage != 7 || *reads != 1 {
		t.Fatalf("read %+v in %d requests, want isolated at 7x in one", got, *reads)
	}
	// Flat: the account holds no position anywhere.
	setting := f.onInfo
	f.onInfo = func(req map[string]any) (any, bool) {
		if req["type"] == "clearinghouseState" {
			return map[string]any{"assetPositions": []any{},
				"marginSummary": map[string]any{"accountValue": "5"}}, true
		}
		return setting(req)
	}
	all, err := tr.MarketSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if all["ETHUSDC"] != got {
		t.Errorf("settings %+v do not name the market just read", all)
	}
}

// Changing the mode keeps the leverage.
func TestHyperliquidMarginModeKeepsTheLeverage(t *testing.T) {
	f := newFakeHL(t)
	withSetting(f, "cross", 7)
	tr := newHLTrader(t)

	if err := tr.SetMarginType(context.Background(), "ETHUSDC", domain.MarginIsolated); err != nil {
		t.Fatal(err)
	}
	ups := f.actionsOf("updateLeverage")
	if len(ups) != 1 || ups[0]["isCross"] != false || ups[0]["leverage"] != float64(7) {
		t.Fatalf("updates %s: want isolated at the 7x it already had", dump(ups))
	}
}

// A refused mode change while a position is open is said as what to do.
func TestHyperliquidModeChangeRefusalIsASentence(t *testing.T) {
	err := hlSettingAnswer("BTCUSDC", errorString("hyperliquid {\"status\":\"err\",\"response\":\"Cannot switch leverage type with open position.\"}"))
	if err == nil || !strings.Contains(err.Error(), "Close the position") {
		t.Errorf("got %v", err)
	}
}

type errorString string

func (e errorString) Error() string { return string(e) }

// Margin moves in USDC's own millionths, whatever the coin sizes in.
func TestHyperliquidMarginMovesInUSDCMillionths(t *testing.T) {
	f := newFakeHL(t)
	f.onAction = func(map[string]any) any {
		return map[string]any{"status": "ok", "response": map[string]any{"type": "default"}}
	}
	tr := newHLTrader(t)

	// DOGE sizes in whole coins; the margin is still 10.7 dollars.
	if err := tr.AdjustMargin(context.Background(), "DOGEUSDC", 10.7); err != nil {
		t.Fatal(err)
	}
	if err := tr.AdjustMargin(context.Background(), "DOGEUSDC", -2.5); err != nil {
		t.Fatal(err)
	}
	got := f.actionsOf("updateIsolatedMargin")
	if len(got) != 2 {
		t.Fatalf("%d margin actions, want 2", len(got))
	}
	if got[0]["ntli"] != float64(10_700_000) || got[1]["ntli"] != float64(-2_500_000) {
		t.Errorf("ntli %v and %v, want 10700000 and -2500000", got[0]["ntli"], got[1]["ntli"])
	}
	if got[0]["isBuy"] != true {
		t.Errorf("isBuy %v", got[0]["isBuy"])
	}
}
