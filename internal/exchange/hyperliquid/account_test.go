package hyperliquid

import (
	"encoding/json"
	"errors"
	"math"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// The fills replayed on subscribing are marked as such, and the ones after are
// fills: authoritative, with the venue's trade and order ids.
func TestDecodeAccountFillsFromCapturedFrames(t *testing.T) {
	frames := fixture(t, "hyperliquid__userFills.jsonl")
	first, err := DecodeAccount(frames[0])
	if err != nil {
		t.Fatal(err)
	}
	if !first.Snapshot || first.Changed {
		t.Errorf("the subscribe replay read as snapshot %v changed %v", first.Snapshot, first.Changed)
	}
	for _, raw := range frames[1:] {
		got, err := DecodeAccount(raw)
		if err != nil {
			t.Fatal(err)
		}
		if got.Snapshot || !got.Changed || len(got.Fills) == 0 {
			t.Fatalf("a live fill frame read as %+v", got)
		}
		for _, f := range got.Fills {
			if f.VenueTradeID == "" || f.VenueOrderID == "" || f.Price <= 0 || f.Qty <= 0 ||
				f.FeeAsset != "USDC" || f.Venue != domain.Hyperliquid || f.AtMS <= 0 {
				t.Errorf("fill %+v", f)
			}
		}
	}
}

// A fill's figures, exactly.
func TestFillDomain(t *testing.T) {
	f := Fill{Coin: "kPEPE", Px: "0.004313", Sz: "1000", Side: "A", Time: 7, Oid: 9, Tid: 11,
		Fee: "0.0012", BuilderFee: "0.0003", FeeToken: "USDC", ClosedPnl: "-1.5"}.Domain()
	if f.Symbol != "KPEPEUSDC" || f.Side != domain.Sell || f.VenueTradeID != "11" || f.VenueOrderID != "9" {
		t.Errorf("fill %+v", f)
	}
	if math.Abs(f.Fee-0.0015) > 1e-12 {
		t.Errorf("fee %v, want the venue's and the builder's together", f.Fee)
	}
	if f.RealizedPnL != -1.5 {
		t.Errorf("realised %v", f.RealizedPnL)
	}
}

// Positions and the balance from a pushed account, the same figures the REST
// read gives: the shared side by sign, the mark from the value, the free
// margin as the account value less what is in use.
func TestDecodeAccountStateFromCapturedFrame(t *testing.T) {
	got, err := DecodeAccount(fixture(t, "hyperliquid__clearinghouseStateFrame.jsonl")[0])
	if err != nil {
		t.Fatal(err)
	}
	if got.State == nil {
		t.Fatal("no state")
	}
	ps := got.State.Positions()
	if len(ps) != 3 {
		t.Fatalf("%d positions, want 3", len(ps))
	}
	by := map[domain.Symbol]domain.Position{}
	for _, p := range ps {
		by[p.Symbol] = p
	}
	if p := by["ATOMUSDC"]; p.Side != domain.Sell || p.Qty != 2718.34 || p.MarginMode != domain.MarginCross {
		t.Errorf("ATOM %+v: want a cross short of 2718.34", p)
	}
	if p := by["BTCUSDC"]; p.Side != domain.Buy || p.Mark <= 0 || p.Leverage <= 0 {
		t.Errorf("BTC %+v", p)
	}
	b := got.State.Balance()
	if b.Asset != "USDC" || !b.FreeKnown || b.Equity <= 0 || b.Free <= 0 || b.Free > b.Equity {
		t.Errorf("balance %+v", b)
	}
}

// An isolated position holds what was put in, which is the margin in use
// less the profit on it.
func TestIsolatedMarginIsWhatWasPutIn(t *testing.T) {
	var s State
	s.AssetPositions = make([]struct {
		Position struct {
			Coin     string `json:"coin"`
			Szi      string `json:"szi"`
			Leverage struct {
				Type  string  `json:"type"`
				Value float64 `json:"value"`
			} `json:"leverage"`
			EntryPx        string  `json:"entryPx"`
			PositionValue  string  `json:"positionValue"`
			UnrealizedPnl  string  `json:"unrealizedPnl"`
			LiquidationPx  *string `json:"liquidationPx"`
			MarginUsed     string  `json:"marginUsed"`
			ReturnOnEquity string  `json:"returnOnEquity"`
		} `json:"position"`
	}, 1)
	p := &s.AssetPositions[0].Position
	liq := "70000"
	p.Coin, p.Szi, p.EntryPx, p.PositionValue = "BTC", "-0.01", "80000", "790"
	p.Leverage.Type, p.Leverage.Value = "isolated", 10
	p.UnrealizedPnl, p.MarginUsed, p.LiquidationPx = "10", "90", &liq
	got := s.Positions()[0]
	if got.MarginMode != domain.MarginIsolated || got.IsolatedWallet != 80 || got.MarginUsed != 80 {
		t.Errorf("isolated %+v: want 80 put in", got)
	}
	if got.Mark != 79000 || got.LiquidationPx != 70000 || got.Side != domain.Sell {
		t.Errorf("isolated %+v", got)
	}
}

// Only the statuses that end an order become order events, and every way of
// cancelling counts.
func TestOrderUpdatesKeepOnlyTheEnd(t *testing.T) {
	raw := []byte(`{"channel":"orderUpdates","data":[
		{"order":{"coin":"BTC","side":"B","limitPx":"87150","sz":"0","oid":5,"timestamp":1,"origSz":"0.002","cloid":"0x0123456789abcdef0123456789abcdef"},"status":"filled","statusTimestamp":9},
		{"order":{"coin":"ETH","side":"A","limitPx":"1","sz":"0.5","oid":6,"timestamp":1,"origSz":"1"},"status":"reduceOnlyCanceled","statusTimestamp":9},
		{"order":{"coin":"ETH","side":"A","limitPx":"1","sz":"1","oid":7,"timestamp":1,"origSz":"1"},"status":"open","statusTimestamp":9},
		{"order":{"coin":"ETH","side":"A","limitPx":"1","sz":"1","oid":8,"timestamp":1,"origSz":"1"},"status":"triggered","statusTimestamp":9}
	]}`)
	got, err := DecodeAccount(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !got.Changed || len(got.Orders) != 2 {
		t.Fatalf("frame %+v: want the filled and the cancelled, and a nudge", got)
	}
	f, c := got.Orders[0], got.Orders[1]
	if f.Status != domain.StatusFilled || f.ClientOrderID != "0123456789abcdef0123456789abcdef" ||
		f.FilledQty != 0.002 || f.Price != 0 {
		t.Errorf("filled %+v: want the id unprefixed and no price written over the ledger", f)
	}
	if c.Status != domain.StatusCanceled || c.FilledQty != 0.5 {
		t.Errorf("cancelled %+v", c)
	}
}

func TestAccountErrorFrameIsAnError(t *testing.T) {
	if _, err := DecodeAccount([]byte(`{"channel":"error","data":"bad"}`)); !errors.Is(err, ErrRefused) {
		t.Errorf("got %v", err)
	}
}

// Hyperliquid's modify replaces an order: the old id is cancelled and a new
// one opens with the same client id, in one frame. The cancel is not the
// order ending, and read as one it closed the ledger row and the bracket
// planned on it. Captured from the first live drag of a resting limit.
func TestAccountModifyIsNotACancel(t *testing.T) {
	raw := []byte(`{"channel":"orderUpdates","data":[
		{"order":{"coin":"XRP","side":"B","limitPx":"1.3006","sz":"9.0","oid":562607980729,"timestamp":1790874151426,"origSz":"9.0","cloid":"0x9006dc74c1216c9ba1796fa76ae05a9e"},"status":"canceled","statusTimestamp":1790874250426},
		{"order":{"coin":"XRP","side":"B","limitPx":"1.2458","sz":"9.0","oid":562609984906,"timestamp":1790874250426,"origSz":"9.0","cloid":"0x9006dc74c1216c9ba1796fa76ae05a9e"},"status":"open","statusTimestamp":1790874250426}
	]}`)
	got, err := DecodeAccount(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Orders) != 1 {
		t.Fatalf("orders %+v: want only the replacement", got.Orders)
	}
	o := got.Orders[0]
	if o.Status != domain.StatusOpen || o.VenueOrderID != "562609984906" ||
		o.ClientOrderID != "9006dc74c1216c9ba1796fa76ae05a9e" {
		t.Errorf("replacement %+v: want the new id, open, under the same client id", o)
	}
	if o.Symbol != "XRPUSDC" || o.Qty != 9 {
		t.Errorf("replacement %+v: want 9 XRPUSDC", o)
	}
}

// A cancel with no replacement in the frame is still a cancel, client id or not.
func TestAccountCancelWithAClientIDStillEnds(t *testing.T) {
	raw := []byte(`{"channel":"orderUpdates","data":[
		{"order":{"coin":"XRP","side":"B","limitPx":"1.3006","sz":"9.0","oid":1,"timestamp":1,"origSz":"9.0","cloid":"0x9006dc74c1216c9ba1796fa76ae05a9e"},"status":"canceled","statusTimestamp":2}
	]}`)
	got, err := DecodeAccount(raw)
	if err != nil {
		t.Fatal(err)
	}
	if len(got.Orders) != 1 || got.Orders[0].Status != domain.StatusCanceled {
		t.Errorf("orders %+v: want the cancel", got.Orders)
	}
}

// A unified account keeps its USDC on the spot side and backs perpetuals with
// it. The perp state alone says the account is worth what has been moved
// across, 1.76, and the spot sheet alone counts all of that as held, so the
// ticket offered 5.36 while Hyperliquid's own offered about 6.55. Figures from
// the live account with an 8 XRP long open.
func TestHeadlineOnAUnifiedAccount(t *testing.T) {
	var st State
	if err := json.Unmarshal([]byte(`{"marginSummary":{"accountValue":"1.763496","totalMarginUsed":"0.59756"},
		"assetPositions":[{"position":{"coin":"XRP","szi":"8.0","unrealizedPnl":"0.0016","marginUsed":"0.59756"}}]}`), &st); err != nil {
		t.Fatal(err)
	}

	b := Headline(st, 7.120438, true)
	near := func(a, b float64) bool { return a-b < 1e-6 && b-a < 1e-6 }
	if !near(b.Equity, 7.122038) || !near(b.Free, 6.524478) || !b.FreeKnown {
		t.Errorf("unified: equity %g free %g, want 7.122038 and 6.524478", b.Equity, b.Free)
	}
	if len(b.Assets) != 1 || b.Assets[0].Asset != Settle || !near(b.Assets[0].Free, 6.524478) {
		t.Errorf("unified: sheet %+v, want one USDC row with the same free figure", b.Assets)
	}

	// A manual account keeps the perpetuals apart from spot, and only what
	// is in the perp account backs an order.
	m := Headline(st, 7.120438, false)
	if !near(m.Equity, 1.763496) || !near(m.Free, 1.165936) {
		t.Errorf("manual: equity %g free %g, want 1.763496 and 1.165936", m.Equity, m.Free)
	}
}

func TestUnifiedModes(t *testing.T) {
	for mode, want := range map[string]bool{
		"unifiedAccount": true, "portfolioMargin": true, "disabled": false, "default": false, "": false,
	} {
		if got := Unified(mode); got != want {
			t.Errorf("Unified(%q) = %v, want %v", mode, got, want)
		}
	}
}

// The pushed list, read the way the REST listing is: a resting limit, a
// position stop sized zero that closes the whole position, and a stop entry
// whose limit price is only its slippage cap. All three shapes were captured
// from the live account on 2026-10-01.
func TestDecodeTheOpenOrdersList(t *testing.T) {
	raw := []byte(`{"channel":"openOrders","data":{"dex":"","user":"0xa0bf","orders":[
		{"coin":"XRP","side":"B","limitPx":"1.277","sz":"9.0","oid":563191264115,"timestamp":1790924774124,"triggerCondition":"N/A","isTrigger":false,"triggerPx":"0.0","children":[],"isPositionTpsl":false,"reduceOnly":false,"orderType":"Limit","origSz":"9.0","tif":"Gtc","cloid":"0x5317edabdfce6c96f248c583524cb97a"},
		{"coin":"XRP","side":"A","limitPx":"1.2922","sz":"0.0","oid":562620132218,"timestamp":1790874940623,"triggerCondition":"Price below 1.3602","isTrigger":true,"triggerPx":"1.3602","children":[],"isPositionTpsl":true,"reduceOnly":true,"orderType":"Stop Market","origSz":"0.0","tif":null,"cloid":"0x0628b53caf767638543e64882669ff92"},
		{"coin":"XRP","side":"B","limitPx":"1.6809","sz":"7.0","oid":562625984293,"timestamp":1790875278242,"triggerCondition":"Price above 1.6009","isTrigger":true,"triggerPx":"1.6009","children":[],"isPositionTpsl":false,"reduceOnly":false,"orderType":"Stop Market","origSz":"7.0","tif":null,"cloid":"0xa894e00ac29b4051f32a4fd30ff5b1cd"}
	]}}`)
	got, err := DecodeAccount(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !got.OpenOrdersSeen || len(got.OpenOrders) != 3 {
		t.Fatalf("frame %+v, want the list of three", got)
	}
	lim, sl, stop := got.OpenOrders[0], got.OpenOrders[1], got.OpenOrders[2]
	if lim.VenueOrderID != "563191264115" || lim.ClientOrderID != "5317edabdfce6c96f248c583524cb97a" ||
		lim.Symbol != "XRPUSDC" || lim.Side != domain.Buy || lim.Type != domain.Limit ||
		lim.Price != 1.277 || lim.Qty != 9 || lim.Purpose != domain.PurposeEntry || lim.Status != domain.StatusOpen {
		t.Errorf("limit %+v", lim)
	}
	if sl.Purpose != domain.PurposeSL || sl.TriggerPrice != 1.3602 || !sl.ClosePosition || !sl.ReduceOnly ||
		sl.Side != domain.Sell || sl.Price != 0 {
		t.Errorf("position stop %+v", sl)
	}
	if stop.Purpose != domain.PurposeEntry || stop.Type != domain.Stop || stop.TriggerPrice != 1.6009 ||
		stop.Price != 0 || stop.Qty != 7 {
		t.Errorf("stop entry %+v: want it at its trigger, with no price", stop)
	}
}

func TestDecodeTheSpotBalances(t *testing.T) {
	raw := []byte(`{"channel":"spotState","data":{"user":"0xa0bf","spotState":{"balances":[{"coin":"USDC","token":0,"total":"7.152964","hold":"0.0","entryNtl":"0.0"},{"coin":"USDE","token":235,"total":"0.0","hold":"0.0","entryNtl":"0.0"}]}}}`)
	got, err := DecodeAccount(raw)
	if err != nil {
		t.Fatal(err)
	}
	if !got.SpotSeen || got.SpotUSDC != 7.152964 {
		t.Errorf("spot %v %v, want 7.152964", got.SpotSeen, got.SpotUSDC)
	}
}

// A frame names the exchange it covers.
func TestAccountFramesNameTheirExchange(t *testing.T) {
	fr, err := DecodeAccount([]byte(`{"channel":"clearinghouseState","data":{"dex":"xyz","user":"x","clearinghouseState":{"marginSummary":{"accountValue":"5"},"assetPositions":[{"position":{"coin":"xyz:TSLA","szi":"0.1","entryPx":"379","positionValue":"37.9","leverage":{"type":"isolated","value":10},"marginUsed":"3.79","unrealizedPnl":"0"}}]}}}`))
	if err != nil {
		t.Fatal(err)
	}
	if fr.Dex != XYZ || fr.State == nil {
		t.Fatalf("frame %+v", fr)
	}
	ps := fr.State.Positions()
	if len(ps) != 1 || ps[0].Symbol != "XYZ:TSLAUSDC" || ps[0].MarginMode != domain.MarginIsolated {
		t.Errorf("positions %+v", ps)
	}
	oo, err := DecodeAccount([]byte(`{"channel":"openOrders","data":{"dex":"xyz","user":"x","orders":[]}}`))
	if err != nil || oo.Dex != XYZ || !oo.OpenOrdersSeen {
		t.Errorf("open orders frame %+v, %v", oo, err)
	}
}

func twoExchanges(t *testing.T) map[string]State {
	t.Helper()
	var main, xyz State
	if err := json.Unmarshal([]byte(`{"marginSummary":{"accountValue":"100","totalMarginUsed":"20"},"time":5,
		"assetPositions":[{"position":{"coin":"BTC","szi":"0.001","unrealizedPnl":"2","marginUsed":"20"}}]}`), &main); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal([]byte(`{"marginSummary":{"accountValue":"30","totalMarginUsed":"10"},"time":7,
		"assetPositions":[{"position":{"coin":"xyz:TSLA","szi":"0.1","unrealizedPnl":"-1","marginUsed":"10"}}]}`), &xyz); err != nil {
		t.Fatal(err)
	}
	return map[string]State{"": main, XYZ: xyz}
}

// On a manual account each exchange is its own purse: the account is worth
// both, a crypto order draws on the main one, an xyz order on xyz's.
func TestHeadlineOverTwoExchangesOnAManualAccount(t *testing.T) {
	b := HeadlineAll(twoExchanges(t), 500, false)
	if b.Equity != 130 || b.Free != 80 || b.Shared {
		t.Errorf("equity %g free %g shared %v, want 130, 80, false", b.Equity, b.Free, b.Shared)
	}
	if got := b.FreeOn(Settle, XYZ); got != 20 {
		t.Errorf("xyz free %g, want 20", got)
	}
	if got := b.FreeOn(Settle, ""); got != 80 {
		t.Errorf("main free %g, want 80", got)
	}
	if got := b.FreeOn(Settle, "flx"); got != 0 {
		t.Errorf("an exchange nothing was moved to has %g free, want 0", got)
	}
	if b.AtMS != 7 {
		t.Errorf("stamped %d, want the latest frame's 7", b.AtMS)
	}
	// The header adds up the sheet: moving a dollar to xyz must not make the
	// account a dollar poorer.
	if len(b.Assets) != 1 || b.Assets[0].Total != 130 || b.Assets[0].Free != 80 {
		t.Errorf("sheet %+v, want the whole account's 130 with the main purse's 80 free", b.Assets)
	}
}

// On a unified account the spot USDC backs both exchanges: their profit and
// margin count against one balance, and each can draw on all of what is free.
func TestHeadlineOverTwoExchangesOnAUnifiedAccount(t *testing.T) {
	b := HeadlineAll(twoExchanges(t), 500, true)
	// 500 spot + 2 - 1 profit, less 30 of margin in use.
	if b.Equity != 501 || b.Free != 471 || !b.Shared {
		t.Errorf("equity %g free %g shared %v, want 501, 471, true", b.Equity, b.Free, b.Shared)
	}
	if b.FreeOn(Settle, XYZ) != 471 || b.FreeOn(Settle, "") != 471 {
		t.Errorf("each exchange draws on the shared free figure: %+v", b.Dexes)
	}
}
