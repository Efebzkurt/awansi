package trade

import (
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func btc() domain.Instrument {
	return domain.Instrument{
		Symbol: "BTCUSDT", Base: "BTC", Quote: "USDT",
		TickSize: 0.1, StepSize: 0.001, MinQty: 0.001, MinNotional: 5,
		ContractSize: 1, MaxLeverage: 125, PriceDp: 1, QtyDp: 3,
	}
}

func req() Request {
	return Request{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Buy,
		Type: domain.Market, Qty: 0.01, Leverage: 10, ClientOrderID: "0123456789abcdef0123456789abcdef",
	}
}

func acct() Account { return Account{Equity: 10_000, Free: 9_000} }

func lim() Limits { return Limits{MaxNotional: MaxNotionalDefault, MaxLeverage: 125} }

func TestValidateAcceptsAPlainMarketOrder(t *testing.T) {
	got, err := Validate(req(), btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Qty != 0.01 || got.Side != domain.Buy || got.Leverage != 10 {
		t.Fatalf("order = %+v", got)
	}
	// A market order carries no price: sending one would be a limit.
	if got.Price != 0 {
		t.Errorf("market order carried price %v", got.Price)
	}
}

func TestValidateRoundsLimitPriceToTick(t *testing.T) {
	r := req()
	r.Type, r.Price = domain.Limit, 77_000.04
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Price != 77_000 {
		t.Fatalf("price = %v, want 77000", got.Price)
	}
}

// The real failure is a misplaced decimal, which lands the price by a factor of
// ten. Rounding to the nearest tick can never move a value more than half a
// tick, so a half-tick check would be arithmetic that cannot fail.
func TestValidateRejectsPriceFarFromMarket(t *testing.T) {
	r := req()
	r.Type, r.Price = domain.Limit, 7_700 // one digit short of 77,000
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil {
		t.Fatal("a limit price ten times off was accepted")
	}
	if !strings.Contains(err.Error(), "decimal") {
		t.Errorf("err = %v, want it to point at the decimal point", err)
	}

	// A resting order some way from the market is ordinary and must pass.
	r.Price = 70_000
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err != nil {
		t.Fatalf("an ordinary resting limit was refused: %v", err)
	}
}

func TestValidateRequiresPriceOnLimit(t *testing.T) {
	r := req()
	r.Type = domain.Limit
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
		t.Fatal("a limit order with no price was accepted")
	}
}

// Floor, never round: rounding up asks for margin the account may not have.
func TestValidateFloorsSizeToStep(t *testing.T) {
	r := req()
	r.Qty = 0.0119
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Qty != 0.011 {
		t.Fatalf("qty = %v, want 0.011 (floored, not rounded to 0.012)", got.Qty)
	}
}

// 0.3/0.1 is 2.9999999999999996 in binary floating point, and a bare Floor
// turns a valid 0.3 into 0.2.
func TestFloorToStepHandlesBinaryFloat(t *testing.T) {
	if got := floorToStep(0.3, 0.1); got < 0.2999 {
		t.Fatalf("floorToStep(0.3, 0.1) = %v, want ~0.3", got)
	}
	if got := floorToStep(0.29, 0.1); got > 0.2001 {
		t.Fatalf("floorToStep(0.29, 0.1) = %v, want ~0.2", got)
	}
}

func TestValidateRejectsBelowMinimums(t *testing.T) {
	t.Run("min qty", func(t *testing.T) {
		r := req()
		r.Qty = 0.0001
		if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
			t.Fatal("a size under the minimum was accepted")
		}
	})

	t.Run("min notional names the shortfall", func(t *testing.T) {
		// A cheap market, where one step is worth less than the minimum. On BTC
		// a single step already clears it, so the case cannot arise there.
		inst := domain.Instrument{
			Symbol: "DOGEUSDT", Base: "DOGE", Quote: "USDT",
			TickSize: 0.00001, StepSize: 1, MinQty: 1, MinNotional: 5,
			ContractSize: 1, MaxLeverage: 50,
		}
		r := req()
		r.Symbol = "DOGEUSDT"
		r.Qty = 10 // 10 x 0.20 = 2.00, under the 5.00 minimum
		_, err := Validate(r, inst, 0.20, acct(), lim())
		if err == nil {
			t.Fatal("an order below the minimum notional was accepted")
		}
		// The message has to say what to change; a bare rejection sends the
		// user to the exchange's website to guess.
		if !strings.Contains(err.Error(), "5 USDT") {
			t.Errorf("err = %v, want it to name the minimum", err)
		}
	})

	// One step of BTC is worth 77 and the minimum value is 5. Both orders are
	// told 77, the number that goes through, rather than one being told 5 and
	// then, at 5, being told about the step.
	t.Run("a step worth more than the minimum is the minimum", func(t *testing.T) {
		for _, n := range []float64{3, 50} {
			r := req()
			r.Qty, r.Notional = 0, n
			_, err := Validate(r, btc(), 77_000, acct(), lim())
			if err == nil {
				t.Fatalf("a %v dollar order was accepted", n)
			}
			if !strings.Contains(err.Error(), "cannot be less than 77 USDT") {
				t.Errorf("notional %v: err = %v, want the value of one step", n, err)
			}
		}
	})

	// The minimum is 50 and a step is worth 30, so the smallest order is two
	// steps, 60. At 55 the floor leaves one step, and telling that order the
	// minimum is 50 is telling it something it already cleared.
	t.Run("whole steps to clear the minimum", func(t *testing.T) {
		inst := btc()
		inst.MinNotional = 50
		r := req()
		r.Qty, r.Notional = 0, 55
		_, err := Validate(r, inst, 30_000, acct(), lim())
		if err == nil || !strings.Contains(err.Error(), "cannot be less than 60 USDT") {
			t.Errorf("err = %v, want the value of two steps", err)
		}
		r.Notional = 60
		if _, err := Validate(r, inst, 30_000, acct(), lim()); err != nil {
			t.Errorf("the named minimum was refused: %v", err)
		}
	})
}

// The venue's ceiling at a multiplier. The account could afford far more, so
// the ladder is the only thing saying no, and it counts the position already
// held because the venue's ceiling is on the whole position.
func TestValidateRefusesAPositionOverTheVenueCeiling(t *testing.T) {
	l := lim()
	l.MaxNotional = 2_000_000
	l.Ladder = []domain.LeverageTier{
		{MaxNotional: 50_000, MaxLeverage: 125},
		{MaxNotional: 250_000, MaxLeverage: 100},
		{MaxNotional: 1_000_000, MaxLeverage: 50},
	}
	rich := Account{Asset: "USDT", Equity: 100_000, Free: 100_000}

	r := req()
	r.Qty, r.Notional, r.Leverage = 0, 60_000, 110
	_, err := Validate(r, btc(), 77_000, rich, l)
	if err == nil || !strings.Contains(err.Error(), "At 110x the largest position on this market is 50000 USDT.") {
		t.Errorf("err = %v, want the ceiling at 110x", err)
	}

	// The same order at 50x is inside the ladder.
	r.Leverage = 50
	if _, err := Validate(r, btc(), 77_000, rich, l); err != nil {
		t.Errorf("an order inside the ladder was refused: %v", err)
	}

	// Fits on its own at 110x, but not on top of what is already held.
	r.Leverage, r.Notional = 110, 40_000
	l.Held = 20_000
	_, err = Validate(r, btc(), 77_000, rich, l)
	if err == nil || !strings.Contains(err.Error(), "you already hold 20000") {
		t.Errorf("err = %v, want the held position counted", err)
	}

	// A close is not bounded by it: it makes the position smaller.
	r.ReduceOnly = true
	if _, err := Validate(r, btc(), 77_000, rich, l); err != nil {
		t.Errorf("a reduce-only order was refused: %v", err)
	}
}

func TestValidateSizesFromNotional(t *testing.T) {
	r := req()
	r.Qty, r.Notional = 0, 7_700
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Qty != 0.1 {
		t.Fatalf("qty = %v, want 0.1", got.Qty)
	}
}

func TestValidateSizesFromRiskPct(t *testing.T) {
	r := req()
	r.Qty, r.RiskPct, r.Leverage = 0, 10, 5
	// 10,000 equity x 10% x 5 leverage = 5,000 notional / 77,000 = 0.064935...
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Qty != 0.064 {
		t.Fatalf("qty = %v, want 0.064", got.Qty)
	}
}

// Two sizings that disagree have no right answer, and silently picking one is
// how an order ends up a different size than intended.
func TestValidateRejectsAmbiguousSize(t *testing.T) {
	r := req()
	r.Notional = 1000 // Qty is already set
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
		t.Fatal("an order with two sizings was accepted")
	}

	r = req()
	r.Qty = 0
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
		t.Fatal("an order with no size was accepted")
	}
}

func TestValidateClampsLeverage(t *testing.T) {
	t.Run("over the instrument max", func(t *testing.T) {
		r := req()
		r.Leverage = 200
		if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
			t.Fatal("200x was accepted on a 125x market")
		}
	})

	t.Run("falls back when the venue will not say", func(t *testing.T) {
		inst := btc()
		inst.MaxLeverage = 0 // a venue that does not say
		r := req()
		r.Leverage = 50
		_, err := Validate(r, inst, 77_000, acct(), Limits{})
		if err == nil {
			t.Fatalf("50x was accepted with no known ceiling; want a clamp at %d",
				MaxLeverageFallback)
		}
	})

	t.Run("zero means one", func(t *testing.T) {
		r := req()
		r.Leverage = 0
		got, err := Validate(r, btc(), 77_000, acct(), lim())
		if err != nil {
			t.Fatal(err)
		}
		if got.Leverage != 1 {
			t.Fatalf("leverage = %d, want 1", got.Leverage)
		}
	})
}

// The insurance against a UI bug that puts an extra digit on a size.
func TestValidateEnforcesAbsoluteNotionalCap(t *testing.T) {
	r := req()
	r.Qty = 0
	r.Notional = 60_000
	_, err := Validate(r, btc(), 77_000, Account{Equity: 1e9, Free: 1e9}, lim())
	if err == nil {
		t.Fatal("an order over the absolute cap was accepted")
	}
	if !strings.Contains(err.Error(), "single order") {
		t.Errorf("err = %v, want it to name the per-order cap", err)
	}
}

func TestValidateEnforcesBuyingPower(t *testing.T) {
	r := req()
	r.Qty, r.Notional, r.Leverage = 0, 20_000, 1
	_, err := Validate(r, btc(), 77_000, Account{Equity: 1_000, Free: 1_000}, lim())
	if err == nil {
		t.Fatal("an order beyond buying power was accepted")
	}

	// The same order at 25x is affordable, which is the whole point of leverage.
	r.Leverage = 25
	if _, err := Validate(r, btc(), 77_000, Account{Equity: 1_000, Free: 1_000}, lim()); err != nil {
		t.Fatalf("an affordable leveraged order was refused: %v", err)
	}
}

// A reduce-only order releases margin rather than consuming it, so free margin
// must not bound it, otherwise a losing position cannot be closed.
func TestValidateAllowsReduceOnlyWithNoMargin(t *testing.T) {
	r := req()
	r.ReduceOnly = true
	r.Qty = 0.1
	if _, err := Validate(r, btc(), 77_000, Account{Equity: 10, Free: 0}, lim()); err != nil {
		t.Fatalf("a reduce-only close was refused with no free margin: %v", err)
	}
}

// A stop above the entry on a long is not a stop; it is a loss taken instantly.
func TestValidateChecksBracketSides(t *testing.T) {
	for name, mutate := range map[string]func(*Request){
		"long tp below entry":  func(r *Request) { r.TakeProfit = 70_000 },
		"long sl above entry":  func(r *Request) { r.StopLoss = 80_000 },
		"short tp above entry": func(r *Request) { r.Side = domain.Sell; r.TakeProfit = 80_000 },
		"short sl below entry": func(r *Request) { r.Side = domain.Sell; r.StopLoss = 70_000 },
	} {
		t.Run(name, func(t *testing.T) {
			r := req()
			mutate(&r)
			if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
				t.Fatalf("%s was accepted", name)
			}
		})
	}

	t.Run("a correct long bracket passes", func(t *testing.T) {
		r := req()
		r.TakeProfit, r.StopLoss = 80_000, 75_000
		got, err := Validate(r, btc(), 77_000, acct(), lim())
		if err != nil {
			t.Fatal(err)
		}
		if got.TakeProfit != 80_000 || got.StopLoss != 75_000 {
			t.Fatalf("bracket = %+v", got)
		}
	})

	t.Run("a correct short bracket passes", func(t *testing.T) {
		r := req()
		r.Side = domain.Sell
		r.TakeProfit, r.StopLoss = 74_000, 79_000
		if _, err := Validate(r, btc(), 77_000, acct(), lim()); err != nil {
			t.Fatal(err)
		}
	})
}

// The id is the shape Hyperliquid carries: thirty-two lower case hex digits.
func TestValidateChecksClientOrderID(t *testing.T) {
	for name, id := range map[string]string{
		"empty":       "",
		"too long":    strings.Repeat("a", 33),
		"has a dash":  "tb-ABC123",
		"has a dot":   "tb.ABC123",
		"has a slash": "tb/ABC",
		"has a space": "tb ABC",
	} {
		t.Run(name, func(t *testing.T) {
			r := req()
			r.ClientOrderID = id
			if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
				t.Fatalf("client order id %q was accepted", id)
			}
		})
	}

	r := req()
	r.ClientOrderID = strings.Repeat("a", 32)
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err != nil {
		t.Fatalf("a 32-character alphanumeric id was refused: %v", err)
	}
}

// Hyperliquid carries a client id as a 128-bit number, so it takes only the
// thirty-two hex digits every client mints now, and an older page's id is
// refused here with what to do about it rather than by the venue with a code.
func TestHyperliquidNeedsAHexClientOrderID(t *testing.T) {
	r := req()
	for _, id := range []string{"tbABC123", strings.Repeat("A", 32), strings.Repeat("g", 32), strings.Repeat("a", 31)} {
		r.ClientOrderID = id
		_, err := Validate(r, btc(), 77_000, acct(), lim())
		if err == nil || !strings.Contains(err.Error(), "Reload") {
			t.Errorf("id %q on Hyperliquid: %v", id, err)
		}
	}
	r.ClientOrderID = "0123456789abcdef0123456789abcdef"
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err != nil {
		t.Errorf("a hex id was refused on Hyperliquid: %v", err)
	}
}

func TestValidateNeedsALivePrice(t *testing.T) {
	if _, err := Validate(req(), btc(), 0, acct(), lim()); err == nil {
		t.Fatal("an order was sized against no price")
	}
}

func TestValidateRejectsUnlistedSymbol(t *testing.T) {
	if _, err := Validate(req(), domain.Instrument{}, 77_000, acct(), lim()); err == nil {
		t.Fatal("an order on an unlisted symbol was accepted")
	}
}

func TestParseSide(t *testing.T) {
	for in, want := range map[string]domain.Side{
		"long": domain.Buy, "buy": domain.Buy, "LONG": domain.Buy,
		"short": domain.Sell, "sell": domain.Sell, " Short ": domain.Sell,
	} {
		got, err := ParseSide(in)
		if err != nil || got != want {
			t.Errorf("ParseSide(%q) = %q, %v", in, got, err)
		}
	}
	if _, err := ParseSide("sideways"); err == nil {
		t.Error("an unknown side was accepted")
	}
}

// ---- stop entries --------------------------------------------------------
//
// The rule these all turn on: a stop triggers on the far side of the market
// from where a limit of the same direction would rest. Everything below is that
// sentence, in cases.

func TestValidateAcceptsAStopBuyAboveTheMarket(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 78_000
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.TriggerPrice != 78_000 {
		t.Fatalf("trigger = %v, want 78000", got.TriggerPrice)
	}
	// The order that fires is a market one, so there is no price to send. A
	// price here would rest it on the book, which is the order this is not.
	if got.Price != 0 {
		t.Errorf("stop carried price %v", got.Price)
	}
}

func TestValidateAcceptsAStopSellBelowTheMarket(t *testing.T) {
	r := req()
	r.Side, r.Type, r.TriggerPrice = domain.Sell, domain.Stop, 76_000
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.TriggerPrice != 76_000 {
		t.Fatalf("trigger = %v, want 76000", got.TriggerPrice)
	}
}

// A buy trigger under the market fires the moment it is placed, at the market
// price, a market order typed the long way round, and never what somebody
// arming a breakout meant.
func TestValidateRejectsAStopBuyBelowTheMarket(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 76_000
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil {
		t.Fatal("want an error")
	}
	if !strings.Contains(err.Error(), "triggers above the market") {
		t.Fatalf("err = %v", err)
	}
}

func TestValidateRejectsAStopSellAboveTheMarket(t *testing.T) {
	r := req()
	r.Side, r.Type, r.TriggerPrice = domain.Sell, domain.Stop, 78_000
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil {
		t.Fatal("want an error")
	}
	if !strings.Contains(err.Error(), "triggers below the market") {
		t.Fatalf("err = %v", err)
	}
}

// The touch itself is not the far side of anything: a trigger equal to the mark
// is one tick of noise from firing immediately.
func TestValidateRejectsATriggerOnTheMark(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 77_000
	if _, err := Validate(r, btc(), 77_000, acct(), lim()); err == nil {
		t.Fatal("want an error")
	}
}

func TestValidateRequiresATriggerOnAStop(t *testing.T) {
	r := req()
	r.Type = domain.Stop
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil || !strings.Contains(err.Error(), "needs a trigger price") {
		t.Fatalf("err = %v", err)
	}
}

func TestValidateRoundsTheTriggerToTick(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 78_000.04
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.TriggerPrice != 78_000 {
		t.Fatalf("trigger = %v, want 78000", got.TriggerPrice)
	}
}

// Same decimal-point guard the limit price gets, for the same reason: a trigger
// a factor of ten out is a typo, not a plan.
func TestValidateRejectsATriggerFarFromTheMarket(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 770_000
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil || !strings.Contains(err.Error(), "check the decimal point") {
		t.Fatalf("err = %v", err)
	}
}

// Sized against the trigger rather than the mark: that is the price this order
// gets in at, and a breakout sized off the price it broke from buys the wrong
// amount of it. 1000 USDT at a trigger of 80,000 is 0.0125 BTC, where the same
// notional at the 77,000 mark would have been 0.012.
func TestValidateSizesAStopFromItsTrigger(t *testing.T) {
	r := req()
	r.Type, r.TriggerPrice = domain.Stop, 80_000
	r.Qty, r.Notional = 0, 1_000
	got, err := Validate(r, btc(), 77_000, acct(), lim())
	if err != nil {
		t.Fatal(err)
	}
	if got.Qty != 0.012 {
		t.Fatalf("qty = %v, want 0.0125 floored to the 0.001 step", got.Qty)
	}
}

// An account with nothing in the asset this market margins in.
//
// Refused here rather than sent for the venue to reject, because the venue
// answers with a margin code that names neither the asset nor the fix, and it
// reads as a fault in the terminal. A market margins out of its own quote
// asset, so somebody holding none of it has nothing available there.
func TestValidateRefusesAnAssetTheAccountDoesNotHold(t *testing.T) {
	r := req()
	r.Qty, r.Notional = 0, 100

	usdc := btc()
	usdc.Symbol, usdc.Quote = "BTCUSDC", "USDC"
	r.Symbol = "BTCUSDC"

	_, err := Validate(r, usdc, 77_000, Account{Asset: "USDC", Read: true}, lim())
	if err == nil {
		t.Fatal("an order was accepted against an asset the account holds none of")
	}
	// The asset by name, because "insufficient margin" on an account with money
	// in it is the message that sends somebody to the exchange's website.
	if !strings.Contains(err.Error(), "USDC") {
		t.Fatalf("the refusal does not name the asset: %v", err)
	}
}

// The same zero, from a balance nobody has read, is not a refusal.
//
// Read is what separates them. A venue that has not answered yet leaves these
// figures at zero, and inventing a refusal from an unknown is the thing this
// terminal does not do with prices either. The amend path relies on it: it
// passes a zeroed Account deliberately, because it sizes nothing.
func TestValidateDoesNotRefuseFromABalanceNobodyHasRead(t *testing.T) {
	r := req()
	r.Qty, r.Notional = 0, 100

	if _, err := Validate(r, btc(), 77_000, Account{Asset: "USDT"}, lim()); err != nil {
		t.Fatalf("an order was refused from an unread balance: %v", err)
	}
}

// The buying-power refusal says what currency it is talking about.
func TestBuyingPowerRefusalNamesTheAsset(t *testing.T) {
	r := req()
	r.Qty, r.Notional, r.Leverage = 0, 20_000, 1

	usdc := btc()
	usdc.Symbol, usdc.Quote = "BTCUSDC", "USDC"
	r.Symbol = "BTCUSDC"

	_, err := Validate(r, usdc, 77_000, Account{Asset: "USDC", Equity: 100, Free: 100, Read: true}, lim())
	if err == nil {
		t.Fatal("an order beyond buying power was accepted")
	}
	if !strings.Contains(err.Error(), "USDC") {
		t.Fatalf("the refusal does not name the asset: %v", err)
	}
}

// A limit priced through the market fills at once at the market, and its
// bracket has to clear that price, not the limit's. Live on 2026-11-24: a buy
// limit at 63.00 sent with HYPE at 62.50 filled at 62.497, and its stop at
// 62.60, below the limit, was above the fill and closed the position at once.
func TestABracketIsCheckedAgainstWhereACrossingLimitFills(t *testing.T) {
	r := req()
	r.Type, r.Price = domain.Limit, 77_500
	r.TakeProfit, r.StopLoss = 80_000, 77_200 // below the limit, above the market
	_, err := Validate(r, btc(), 77_000, acct(), lim())
	if err == nil {
		t.Fatal("a stop above the price a crossing buy fills at was accepted")
	}
	if !strings.Contains(err.Error(), "through the market") {
		t.Errorf("error %q does not say why", err)
	}

	// The same stop on a limit resting under the market is a stop.
	r.Price = 77_300
	r.StopLoss = 77_200
	if _, err := Validate(r, btc(), 78_000, acct(), lim()); err != nil {
		t.Errorf("a resting limit's stop below it was refused: %v", err)
	}

	// And a sell limit through the market is checked against the market too.
	s := req()
	s.Side, s.Type, s.Price = domain.Sell, domain.Limit, 76_500
	s.TakeProfit, s.StopLoss = 74_000, 76_800 // above the limit, below the market
	if _, err := Validate(s, btc(), 77_000, acct(), lim()); err == nil {
		t.Error("a stop below the price a crossing sell fills at was accepted")
	}
}
