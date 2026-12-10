package propr

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/secrets"
)

var farFuture = time.Now().Add(24 * time.Hour)

func secretsFor(key string) secrets.Secret { return secrets.Secret{APIKey: key, APISecret: key} }

// An intent is the client order id spelled in Propr's alphabet, and reads back
// to the same id. The pair is one the live API accepted on 2026-11-30.
func TestIntentRoundTrip(t *testing.T) {
	const coid = "cbb8d05a7ab66e5bca82bc6e9ed2db75"
	got := intentOf(coid)
	if got != "6BQ385MYNPDSDWN0NWDTFD5PVN" {
		t.Fatalf("intentOf = %s", got)
	}
	if back := coidOf(got); back != coid {
		t.Fatalf("coidOf = %s, want %s", back, coid)
	}
	if back := coidOf(intentOf("0x" + strings.ToUpper(coid))); back != coid {
		t.Fatalf("a prefixed upper case id should map the same, got %s", back)
	}
	for i := 0; i < 200; i++ {
		n := newIntent()
		if len(n) != 26 || coidOf(n) == "" {
			t.Fatalf("newIntent gave %q", n)
		}
	}
	if coidOf("not-an-intent") != "" || coidOf("ZZZZZZZZZZZZZZZZZZZZZZZZZZ") != "" {
		t.Fatal("garbage must not read as an id")
	}
}

// A sell against a long is sent reduce-only on the long, because Propr opens a
// separate short for a sell that does not say it reduces.
func TestSellAgainstLongReduces(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.002")}
	tr := testTrader(t, f)
	entry, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Sell, Type: domain.Market, Qty: 0.001,
		ClientOrderID: "cbb8d05a7ab66e5bca82bc6e9ed2db75",
	})
	if err != nil {
		t.Fatal(err)
	}
	sent := f.sent[0]
	if !sent.ReduceOnly || sent.PositionSide != "long" || sent.Side != "sell" {
		t.Fatalf("sent %+v, want a reduce-only sell on the long", sent)
	}
	if entry.Purpose != domain.PurposeClose {
		t.Fatalf("purpose %s, want close", entry.Purpose)
	}
	if entry.ClientOrderID != "cbb8d05a7ab66e5bca82bc6e9ed2db75" {
		t.Fatalf("coid %q did not survive the round trip", entry.ClientOrderID)
	}
}

// One order that would close a long and open a short is refused before it is
// sent: Propr would leave both open.
func TestFlipRefused(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.001")}
	tr := testTrader(t, f)
	_, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Sell, Type: domain.Market, Qty: 0.002,
		ClientOrderID: strings.Repeat("a", 32),
	})
	var d exchange.Declined
	if !errors.As(err, &d) {
		t.Fatalf("err = %v, want Declined", err)
	}
	if len(f.sent) != 0 {
		t.Fatalf("sent %d orders, want none", len(f.sent))
	}
}

// A buy with nothing open is an entry on the long side, at the market, IOC.
func TestOpenLong(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	if _, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "XYZ:TSLAUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.5, Price: 250.12,
		ClientOrderID: strings.Repeat("b", 32),
	}); err != nil {
		t.Fatal(err)
	}
	s := f.sent[0]
	if s.Asset != "xyz:TSLA" || s.Type != "limit" || s.PositionSide != "long" || s.ReduceOnly || s.TimeInForce != "GTC" {
		t.Fatalf("sent %+v", s)
	}
}

// A retry of an order Propr already took comes back as that order, not as an
// error: Propr answers a reused intent with a 500 and its idempotency code.
func TestRetryFindsTheOrder(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	coid := strings.Repeat("c", 32)
	price := "40000"
	f.orders = []wireOrder{{OrderID: "urn:prp-order:FIRST", IntentID: intentOf(coid), Asset: "BTC",
		Type: "limit", Side: "buy", Status: "open", Quantity: "0.001", Price: &price}}
	f.refuse = &apiError{Status: 500, Code: codeIdempotency, Message: "order_saga_idempotency_check_failed"}
	entry, _, err := tr.Place(context.Background(), domain.PlaceOrder{
		Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Limit, Qty: 0.001, Price: 40000,
		ClientOrderID: coid,
	})
	if err != nil {
		t.Fatal(err)
	}
	if entry.VenueOrderID != "urn:prp-order:FIRST" {
		t.Fatalf("got %s, want the order already taken", entry.VenueOrderID)
	}
}

// A market entry with a bracket gets its target and stop on the position it
// made, each reduce-only and closing the whole position.
func TestMarketBracket(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	// The position appears a moment after the entry, as on the live API.
	done := make(chan struct{})
	go func() {
		defer close(done)
		_, legs, err := tr.Place(context.Background(), domain.PlaceOrder{
			Symbol: "BTCUSDC", Side: domain.Buy, Type: domain.Market, Qty: 0.001,
			ClientOrderID: strings.Repeat("d", 32), TakeProfit: 60000, StopLoss: 55000,
		})
		if err != nil {
			t.Error(err)
			return
		}
		if len(legs) != 2 || legs[0].Purpose != domain.PurposeTP || legs[1].Purpose != domain.PurposeSL {
			t.Errorf("legs %+v", legs)
		}
	}()
	time.Sleep(100 * time.Millisecond)
	f.mu.Lock()
	f.positions = []wirePosition{longBTC("0.001")}
	f.mu.Unlock()
	<-done
	if len(f.sent) != 3 {
		t.Fatalf("sent %d orders, want entry and two legs", len(f.sent))
	}
	for _, leg := range f.sent[1:] {
		if leg.PositionID != "urn:prp-position:P" || !leg.ReduceOnly || !leg.ClosePosition || leg.Side != "sell" {
			t.Fatalf("leg %+v", leg)
		}
	}
	if f.sent[1].Type != "take_profit_market" || f.sent[2].Type != "stop_market" {
		t.Fatalf("leg types %s %s", f.sent[1].Type, f.sent[2].Type)
	}
}

// Moving a stop withdraws the old one and places one new one; the target that
// did not move is left alone.
func TestProtectReplacesOnlyWhatMoved(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.001")}
	tp, sl := "60000", "55000"
	f.orders = []wireOrder{
		{OrderID: "urn:prp-order:TP", Asset: "BTC", Type: "take_profit_market", Side: "sell",
			Status: "open", Quantity: "0.001", TriggerPrice: &tp, ReduceOnly: true},
		{OrderID: "urn:prp-order:SL", Asset: "BTC", Type: "stop_market", Side: "sell",
			Status: "open", Quantity: "0.001", TriggerPrice: &sl, ReduceOnly: true},
	}
	tr := testTrader(t, f)
	legs, err := tr.Protect(context.Background(), domain.Protection{
		Symbol: "BTCUSDC", Side: domain.Buy, Qty: 0.001, TakeProfit: 60000, StopLoss: 56000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(f.cancels) != 1 || f.cancels[0] != "urn:prp-order:SL" {
		t.Fatalf("cancelled %v, want only the stop", f.cancels)
	}
	if len(legs) != 1 || legs[0].Purpose != domain.PurposeSL || legs[0].TriggerPrice != 56000 {
		t.Fatalf("legs %+v", legs)
	}
}

// Propr has no modify: an amendment is a cancel and a new order, which keeps
// the row's client id so the ledger carries on.
func TestAmendIsCancelAndReplace(t *testing.T) {
	f := newFake(t)
	px := "40000"
	coid := strings.Repeat("e", 32)
	f.orders = []wireOrder{{OrderID: "urn:prp-order:OLD", IntentID: intentOf(coid), Asset: "BTC",
		Type: "limit", Side: "buy", PositionSide: "long", Status: "open", Quantity: "0.002",
		CumulativeQuantity: "0", Price: &px}}
	tr := testTrader(t, f)
	got, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "urn:prp-order:OLD", Side: domain.Buy, Type: domain.Limit,
		Price: 41000, ClientOrderID: coid,
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(f.cancels) != 1 || f.sent[0].Price != "41000" || f.sent[0].Quantity != "0.002" {
		t.Fatalf("cancels %v sent %+v", f.cancels, f.sent)
	}
	if got.VenueOrderID == "urn:prp-order:OLD" || got.ClientOrderID != coid {
		t.Fatalf("got %+v", got)
	}
}

// An amendment that finds its order already filled places nothing.
func TestAmendFilledPlacesNothing(t *testing.T) {
	f := newFake(t)
	px := "40000"
	f.orders = []wireOrder{{OrderID: "urn:prp-order:OLD", Asset: "BTC", Type: "limit", Side: "buy",
		Status: "filled", Quantity: "0.002", CumulativeQuantity: "0.002", Price: &px}}
	tr := testTrader(t, f)
	got, err := tr.AmendOrder(context.Background(), domain.OrderAmend{
		Symbol: "BTCUSDC", VenueOrderID: "urn:prp-order:OLD", Price: 41000,
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.Status != domain.StatusFilled || len(f.sent) != 0 {
		t.Fatalf("got %s and sent %d", got.Status, len(f.sent))
	}
}

// Leverage above Propr's cap is refused here; within it, it is written.
func TestLeverageCap(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	var d exchange.Declined
	if err := tr.SetLeverage(context.Background(), "BTCUSDC", 11); !errors.As(err, &d) {
		t.Fatalf("11x on a 10x market: %v", err)
	}
	if err := tr.SetLeverage(context.Background(), "BTCUSDC", 5); err != nil {
		t.Fatal(err)
	}
	if len(f.puts) != 1 || f.puts[0]["leverage"] != float64(5) {
		t.Fatalf("puts %v", f.puts)
	}
}

// Propr's caps: its own figure for a coin it names, otherwise its class's.
func TestMaxLeverage(t *testing.T) {
	l := wireLeverageLimits{Defaults: map[string]int{"crypto": 2, "equity": 4, "commodity": 5},
		Overrides: map[string]int{"BTC": 10, "xyz:GOLD": 8}}
	for _, c := range []struct {
		coin, class string
		want        int
	}{{"BTC", "crypto", 10}, {"DOGE", "crypto", 2}, {"xyz:TSLA", "stock", 4},
		{"xyz:GOLD", "commodity", 8}, {"xyz:CL", "commodity", 5}, {"NEW", "", 2}} {
		if got := maxLeverage(l, c.coin, c.class); got != c.want {
			t.Errorf("%s: %d, want %d", c.coin, got, c.want)
		}
	}
}

// The daily loss is worked out as Propr's own screen showed it on the probe
// day: a buy and a sell of 0.001 BTC, two fees and an eight cent gain, read as
// $0.04 of $150 used, and the drawdown the same of $300.
func TestChallengeFigures(t *testing.T) {
	f := newFake(t)
	a := f.attempt
	a.Account.Balance = "4999.955508"
	rules, ok := currentRules(a)
	if !ok {
		t.Fatal("no rules")
	}
	c := figures(a, rules, 0.008-0.026244-0.026248, time.Now())
	if c.TargetEquity != 5500 || c.DrawdownFloor != 4700 {
		t.Fatalf("target %v floor %v", c.TargetEquity, c.DrawdownFloor)
	}
	if c.DayStart != 5000 || c.DailyFloor != 4850 {
		t.Fatalf("day start %v floor %v", c.DayStart, c.DailyFloor)
	}
	used := c.DayStart - c.Equity
	if used < 0.0444 || used > 0.0446 {
		t.Fatalf("daily loss used %v, want 0.04", used)
	}
}

// The daily limit is a share of the balance the day began at, not of the
// account's starting size: Propr's rulebook sets it "as a percentage of your
// start-of-day balance". Measured from the starting size, a day that began
// below it showed more room than Propr allows, and a touch of the real floor
// ends the account for good.
func TestTheDailyFloorIsAShareOfTheDaysStart(t *testing.T) {
	f := newFake(t)
	a := f.attempt
	a.Account.Balance = "4900"
	rules, ok := currentRules(a)
	if !ok {
		t.Fatal("no rules")
	}
	c := figures(a, rules, 0, time.Now())
	if c.DayStart != 4900 || c.DailyFloor != 4753 {
		t.Fatalf("day start %v floor %v, want 4900 and 4753", c.DayStart, c.DailyFloor)
	}
}

// The free trial is traded only when nothing paid is active.
func TestPickAttempt(t *testing.T) {
	trial := wireAttempt{AccountID: "T", StartedAt: "2026-11-30T20:00:00Z"}
	trial.Challenge.Slug = "free-trial"
	paid := wireAttempt{AccountID: "P", StartedAt: "2026-11-01T00:00:00Z"}
	paid.Challenge.Slug = "silver-1-step"
	if a, _ := pickAttempt([]wireAttempt{trial, paid}, ""); a.AccountID != "P" {
		t.Fatalf("picked %s, want the paid one", a.AccountID)
	}
	if a, _ := pickAttempt([]wireAttempt{trial}, ""); a.AccountID != "T" {
		t.Fatalf("picked %s, want the trial", a.AccountID)
	}
	if _, ok := pickAttempt(nil, ""); ok {
		t.Fatal("nothing active must say so")
	}
}

// A long and a short on one coin show as the larger; a zero row is dropped.
func TestNetPositions(t *testing.T) {
	short := longBTC("0.003")
	short.PositionSide, short.PositionID = "short", "S"
	zero := longBTC("0")
	zero.Asset = "ETH"
	saw := 0
	got := netPositions([]wirePosition{longBTC("0.001"), short, zero}, func(domain.Symbol) { saw++ })
	if len(got) != 1 || got[0].Side != domain.Sell || got[0].Qty != 0.003 || saw != 1 {
		t.Fatalf("got %+v, warned %d", got, saw)
	}
}

// Socket frames, as the live API sent them, become the account's events. A
// mark moves the open profit at most once a second.
func TestStreamFrames(t *testing.T) {
	var got []domain.AccountEvent
	s := &stream{t: &Trader{}, sink: func(e domain.AccountEvent) { got = append(got, e) },
		held: map[string]wirePosition{}}
	frames := []string{
		`{"type":"position.opened","data":{"positionId":"P","asset":"BTC","positionSide":"long","quantity":"0.001","entryPrice":"58320","markPrice":"58320","unrealizedPnl":"0","marginMode":"cross","leverage":"1"}}`,
		`{"type":"trade.created","data":{"tradeId":"T","orderId":"O","asset":"BTC","side":"buy","quantity":"0.001","price":"58320","fee":"0.026244","feeAsset":"USDC","realizedPnl":"0","executedAt":"2026-11-30T20:54:46.706Z"}}`,
		`{"type":"order.filled","data":{"orderId":"O","intentId":"7AR7P60BWS7C8P51C83XR95YDT","asset":"BTC","type":"market","side":"buy","status":"filled","quantity":"0.001","cumulativeQuantity":"0.001","averageFillPrice":"58320"}}`,
		`{"type":"account.updated","data":{"accountId":"A","balance":"4999.97","marginBalance":"4999.97","availableBalance":"4941.65","totalUnrealizedPnl":"0"}}`,
		`{"type":"mark.updated","data":{"marks":{"hyperliquid":{"BTC":"58330","ETH":"1631"}}}}`,
		`{"type":"position.closed","data":{"positionId":"P","asset":"BTC","positionSide":"long","quantity":"0","status":"closed"}}`,
	}
	for _, fr := range frames {
		s.onMessage([]byte(fr), 1)
	}
	kinds := []domain.AccountEventKind{}
	for _, e := range got {
		kinds = append(kinds, e.Kind)
		if e.Venue != domain.Propr {
			t.Fatalf("event on %s", e.Venue)
		}
	}
	want := []domain.AccountEventKind{domain.AccountPosition, domain.AccountFill, domain.AccountOrder,
		domain.AccountBalance, domain.AccountPosition, domain.AccountBalance, domain.AccountPosition}
	if len(kinds) != len(want) {
		t.Fatalf("kinds %v, want %v", kinds, want)
	}
	for i := range want {
		if kinds[i] != want[i] {
			t.Fatalf("kinds %v, want %v", kinds, want)
		}
	}
	if p := got[4].Position; p.Mark != 58330 || p.UnrealizedPnL < 0.0099 || p.UnrealizedPnL > 0.0101 {
		t.Fatalf("marked position %+v", p)
	}
	if b := got[5].Balance; b.Equity < 4999.979 || b.Equity > 4999.981 {
		t.Fatalf("equity %v", b.Equity)
	}
	if o := got[2].Order; o.Status != domain.StatusFilled || o.ClientOrderID == "" {
		t.Fatalf("order %+v", o)
	}
	if got[len(got)-1].Position.Qty != 0 {
		t.Fatal("a closed position must go out at zero")
	}
}

// A refused key reads as a key problem to the account's health check.
func TestUnauthorizedWording(t *testing.T) {
	e := &apiError{Status: 401, Message: "unauthorized"}
	if !strings.Contains(e.Error(), "unauthorized") || !strings.Contains(e.Error(), "API key") {
		t.Fatalf("%q", e.Error())
	}
}

// Propr sends a challenge's name as a map of languages in one answer and as a
// plain string in another (seen on the live connect, 2026-12-01). Either must
// read, or the account cannot be found at all.
func TestAttemptNameEitherShape(t *testing.T) {
	for _, raw := range []string{
		`{"data":[{"accountId":"A","challenge":{"slug":"x","name":"Max 50K","phases":[{"phaseId":"p","name":"Phase 1"}]}}]}`,
		`{"data":[{"accountId":"A","challenge":{"slug":"x","name":{"en":"Max 50K","fr":"Max"},"phases":[{"phaseId":"p","name":{"en":"Phase 1"}}]}}]}`,
	} {
		var resp page[wireAttempt]
		if err := json.Unmarshal([]byte(raw), &resp); err != nil {
			t.Fatalf("%s: %v", raw, err)
		}
		if got := label(resp.Data[0]); got != "Max 50K" {
			t.Fatalf("label %q", got)
		}
	}
}

// Every read stays within Propr's page size: positions, what rests, and the
// day's trades the challenge is worked out from.
func TestReadsWithinPageSize(t *testing.T) {
	f := newFake(t)
	f.positions = []wirePosition{longBTC("0.001")}
	tr := testTrader(t, f)
	ctx := context.Background()
	if _, err := tr.Positions(ctx); err != nil {
		t.Fatalf("positions: %v", err)
	}
	if _, err := tr.AccountOpenOrders(ctx); err != nil {
		t.Fatalf("open orders: %v", err)
	}
	if _, err := tr.MyTrades(ctx, "BTCUSDC", 0); err != nil {
		t.Fatalf("trades: %v", err)
	}
	if _, err := tr.Challenge(ctx); err != nil {
		t.Fatalf("challenge: %v", err)
	}
}

// A market whose setting was read stays in the full list, though nothing is
// open on it. The account refreshes from the full list straight after reading
// one market, and a list of open positions only wiped the market just read:
// the ticket then showed no mode for Propr at all (seen live, 2026-12-01).
func TestSettingsKeepWhatWasRead(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	ctx := context.Background()
	if _, err := tr.MarketSetting(ctx, "BTCUSDC"); err != nil {
		t.Fatal(err)
	}
	all, err := tr.MarketSettings(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if got := all["BTCUSDC"]; got.MarginMode != "cross" || got.Leverage != 1 {
		t.Fatalf("BTCUSDC %+v in %v", got, all)
	}
	if err := tr.SetLeverage(ctx, "BTCUSDC", 3); err != nil {
		t.Fatal(err)
	}
	if all, _ = tr.MarketSettings(ctx); all["BTCUSDC"].Leverage != 3 {
		t.Fatalf("after a change: %+v", all["BTCUSDC"])
	}
}

// The ladder carries Propr's leverage cap and no invented position size, which
// the ticket drew as "Max Allowed 1,000,000,000,000 USDC" (seen live).
func TestLadderStatesNoSizeCap(t *testing.T) {
	tr := testTrader(t, newFake(t))
	tiers, err := tr.LeverageTiers(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	l := tiers["BTCUSDC"]
	if len(l) != 1 || l[0].MaxLeverage != 10 || l[0].MaxNotional != 0 {
		t.Fatalf("ladder %+v", l)
	}
	if domain.PositionCap(l, 10) != 0 {
		t.Fatal("a cap was stated")
	}
}

// A challenge picked is traded over the rule while it is active, and the rule
// takes over again once it has ended. Before 2026-12-07 a second challenge
// could not be traded at all while a paid one was running.
func TestPickAttemptChosen(t *testing.T) {
	trial := wireAttempt{AccountID: "T", StartedAt: "2026-12-07T10:00:00Z"}
	trial.Challenge.Slug = "free-trial"
	paid := wireAttempt{AccountID: "P", StartedAt: "2026-11-01T00:00:00Z"}
	paid.Challenge.Slug = "silver-1-step"
	if a, _ := pickAttempt([]wireAttempt{trial, paid}, "T"); a.AccountID != "T" {
		t.Fatalf("picked %s, want the chosen trial", a.AccountID)
	}
	if a, _ := pickAttempt([]wireAttempt{paid}, "T"); a.AccountID != "P" {
		t.Fatalf("picked %s, want the paid one once the chosen has ended", a.AccountID)
	}
}

// The picker's list: every active challenge, newest first, the traded one
// marked, and UseAccount moves the mark and the account traded.
func TestAccountsAndUseAccount(t *testing.T) {
	f := newFake(t)
	tr := testTrader(t, f)
	ctx := context.Background()
	first := f.attempt
	first.Challenge.Slug, first.Challenge.Name, first.Account.Type = "silver-1-step", "Silver", "challenge"
	second := first
	second.AccountID, second.AttemptID, second.StartedAt = "urn:prp-account:B", "urn:prp-attempt:B", "2099-01-01T00:00:00Z"
	second.Challenge.Slug, second.Challenge.Name = "free-trial", "Free Trial"
	f.attempts = []wireAttempt{first, second}

	list, err := tr.Accounts(ctx)
	if err != nil || len(list) != 2 {
		t.Fatalf("accounts %+v %v", list, err)
	}
	if list[0].AccountID != second.AccountID || list[0].Trading || !list[1].Trading {
		t.Fatalf("want the newest first and the paid one traded, got %+v", list)
	}
	tr.UseAccount(second.AccountID)
	if id, _ := tr.accountID(ctx); id != second.AccountID {
		t.Fatalf("trading %s, want %s", id, second.AccountID)
	}
	list, _ = tr.Accounts(ctx)
	if !list[0].Trading || list[1].Trading {
		t.Fatalf("mark did not move: %+v", list)
	}
}
