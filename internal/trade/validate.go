// Package trade turns what a browser asked for into an order a venue will
// accept, or an explanation of why it will not.
//
// Every number here is re-derived on the server. The browser computes the same
// figures to draw the ticket, and that copy is a convenience for the user,
// this one is the decision. A size that arrives already rounded, a notional
// already checked, a leverage already clamped: all of it is recomputed, because
// the only thing standing between a bug in the frontend and a real order is
// this file.
package trade

import (
	"errors"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
)

// MaxNotionalDefault caps a single order regardless of margin.
//
// Insurance against the failure that is expensive rather than the one that is
// likely: a UI bug that puts an extra digit on a size, or a percentage applied
// twice. Nobody trading deliberately hits this; a mistake does.
const MaxNotionalDefault = 50_000.0

// MaxLeverageFallback bounds the slider when the venue will not say.
//
// Twenty-five is inside the venue's real limit on every market it lists that
// high, so the clamp can only ever be conservative.
const MaxLeverageFallback = 25

// maxPriceDeviation is how far a limit price may sit from the market.
//
// Half, which no legitimate resting order approaches and every misplaced
// decimal exceeds by an order of magnitude.
const maxPriceDeviation = 0.5

// hexClientOrderIDRe is the id every client mints now: sixteen bytes in lower
// case hex, which is the only shape Hyperliquid can carry.
var hexClientOrderIDRe = regexp.MustCompile(`^[0-9a-f]{32}$`)

// Request is what the browser asked for.
type Request struct {
	Venue  domain.Venue
	Symbol domain.Symbol
	Side   domain.Side
	Type   domain.OrderType
	Price  float64

	// TriggerPrice is where a Stop entry waits. Not a price the order is sent
	// at, the order that fires is a market one, but the level the venue
	// watches for.
	TriggerPrice float64

	// Exactly one of these three says how big. Qty is in base units, Notional
	// in quote currency, RiskPct as a percentage of account equity.
	Qty      float64
	Notional float64
	RiskPct  float64

	Leverage      int
	TakeProfit    float64
	StopLoss      float64
	ReduceOnly    bool
	ClientOrderID string
}

// Account is what the venue currently allows, in the asset this order is
// margined in.
//
// Asset rather than nothing, because the figures below are no longer the
// account's. A venue that margins per quote asset bounds an order on BTCUSDC by
// the USDC line and one on BTCUSDT by the USDT line, and a struct carrying one
// unnamed pair of numbers is how a USDC order gets sized against a USDT balance
// with nothing noticing.
//
// Read says the figures came from the venue at all. A zero from a balance
// nobody has read is an unknown rather than a refusal, and the amend path
// passes a zeroed Account deliberately, because it sizes nothing.
type Account struct {
	Asset  string
	Equity float64
	Free   float64
	Read   bool
}

// Limits bounds one order.
type Limits struct {
	MaxNotional float64
	MaxLeverage int

	// Ladder is the venue's leverage ladder for this market, nil where it has
	// not said. Held is the notional of the position this order adds to, in the
	// same direction, because the venue's ceiling at a multiplier is on the
	// whole position rather than on one order.
	Ladder []domain.LeverageTier
	Held   float64
}

// Validate produces the order to send, or the reason there is none.
//
// Errors are written for the person who will read them in the ticket. "below
// the 5.00 USDT minimum" tells them what to change; "invalid order" sends them
// to the exchange's website to guess.
func Validate(req Request, inst domain.Instrument, mark float64, acct Account, lim Limits) (domain.PlaceOrder, error) {
	var out domain.PlaceOrder

	if req.Symbol == "" || inst.Symbol == "" {
		return out, errors.New("This market is not listed on this exchange.")
	}
	if req.Side != domain.Buy && req.Side != domain.Sell {
		return out, fmt.Errorf("Unknown side %q. Choose long or short.", req.Side)
	}
	if req.Type != domain.Market && req.Type != domain.Limit && req.Type != domain.Stop {
		return out, fmt.Errorf("Unknown order type %q.", req.Type)
	}
	// Hyperliquid's client id is a 128-bit number, so only the full thirty-two
	// hex digits survive the trip. A page loaded before ids were minted that way
	// sends an older shape, which the venue would refuse with a code; this says
	// what to do instead.
	if !hexClientOrderIDRe.MatchString(req.ClientOrderID) {
		return out, errors.New("This page is out of date for Hyperliquid orders. Reload it and send the order again.")
	}
	if mark <= 0 {
		return out, errors.New("There is no live price for this market yet. Please try again in a moment.")
	}

	// Price. A limit needs one; a market takes the mark for its own sizing and
	// sends none.
	price := mark
	if req.Type == domain.Limit {
		if req.Price <= 0 {
			return out, errors.New("A limit order needs a price.")
		}
		rounded := roundToTick(req.Price, inst.TickSize)
		if rounded <= 0 {
			return out, errors.New("That price is too small for this market.")
		}
		// Snapping to the tick is routine and silent, the browser draws at
		// screen resolution and the venue trades on a grid.
		//
		// What is worth refusing is a price nowhere near the market. Rounding
		// can never move a value more than half a tick, so a half-tick check
		// would be arithmetic that cannot fail; the real failure is a decimal
		// in the wrong place, which lands the price by a factor of ten. A limit
		// that far out is either a mistake or an order that will never fill,
		// and both are better refused than accepted silently.
		if dev := math.Abs(rounded-mark) / mark; dev > maxPriceDeviation {
			return out, fmt.Errorf(
				"that price is %.0f%% away from the market at %.*f; check the decimal point",
				dev*100, inst.PriceDp, mark)
		}
		price = rounded
	}

	// The trigger on a stop entry.
	//
	// Two checks, and the second is the one that matters. The first is the same
	// decimal-point guard the limit gets, for the same reason.
	//
	// The second is what makes a stop a stop: it has to be on the far side of
	// the market from where a limit of the same direction would rest. A buy
	// triggers above and a sell below, that is the whole meaning of the order,
	// "get me in only once the market has proved it". A buy trigger below the
	// market is not a stop at all: it would fire the instant it was placed, at
	// the market price, which is a market order typed the long way round. Every
	// venue rejects it with a code; this refuses it in words, before the order
	// leaves.
	trigger := 0.0
	if req.Type == domain.Stop {
		if req.TriggerPrice <= 0 {
			return out, errors.New("A stop entry needs a trigger price.")
		}
		trigger = roundToTick(req.TriggerPrice, inst.TickSize)
		if trigger <= 0 {
			return out, errors.New("That trigger price is too small for this market.")
		}
		if dev := math.Abs(trigger-mark) / mark; dev > maxPriceDeviation {
			return out, fmt.Errorf(
				"that trigger is %.0f%% away from the market at %.*f; check the decimal point",
				dev*100, inst.PriceDp, mark)
		}
		if req.Side == domain.Buy && trigger <= mark {
			return out, fmt.Errorf(
				"a stop buy triggers above the market: %.*f is at or below %.*f, so it would fire at once. "+
					"A buy below the market is a limit",
				inst.PriceDp, trigger, inst.PriceDp, mark)
		}
		if req.Side == domain.Sell && trigger >= mark {
			return out, fmt.Errorf(
				"a stop sell triggers below the market: %.*f is at or above %.*f, so it would fire at once. "+
					"A sell above the market is a limit",
				inst.PriceDp, trigger, inst.PriceDp, mark)
		}
		// Sized against the trigger, not the mark. That is the price this order
		// gets in at if it gets in at all, and sizing a breakout off the price
		// it broke from buys the wrong amount of it.
		price = trigger
	}

	qty, err := resolveSize(req, price, acct, lim)
	if err != nil {
		return out, err
	}

	// The smallest order this market takes, as one figure.
	//
	// A market has three floors, the minimum value, the minimum size and one
	// lot step, and they used to be checked one after another. On BTC at 75,000
	// with a 50 USDT minimum, an order under 50 was told the minimum is 50, and
	// the same order at 50 was then told one step is worth 75. Both true, and
	// only the second mattered. Folded into the size that clears all three, the
	// reader hears one number, and it is the one that works.
	//
	// Checked before the floor as well as after, because flooring a few dollars
	// of BTC turns it into nothing, and nothing has no value to name.
	smallest := smallestQty(inst, price)
	if qty < smallest*(1-1e-9) {
		return out, belowMinimum(inst, smallest*price)
	}

	// Floor, never round. Rounding up can ask for more margin than the account
	// has, and the venue's rejection arrives after the market has moved.
	qty = floorToStep(qty, inst.StepSize)
	if qty <= 0 || qty < smallest*(1-1e-9) {
		return out, belowMinimum(inst, smallest*price)
	}

	notional := qty * price

	lev, err := clampLeverage(req.Leverage, inst, lim)
	if err != nil {
		return out, err
	}

	// A reduce-only order closes what is already there, so it is not bounded by
	// free margin, it releases margin rather than consuming it.
	if !req.ReduceOnly {
		if err := checkNotional(notional, lev, acct, lim); err != nil {
			return out, err
		}
	}

	// The bracket is checked against where the entry fills. A limit priced
	// through the market is not filled at its price: it takes the book at
	// once, at the market. A buy limit at 63.00 sent with the market at 62.50
	// filled at 62.50, and its stop at 62.60, below the limit and above the
	// fill, fired the moment it was placed. Live, on 2026-11-24, from a ticket
	// set up while the market was still above the limit.
	at := price
	if req.Type == domain.Limit && mark > 0 &&
		((req.Side == domain.Buy && price > mark) || (req.Side == domain.Sell && price < mark)) {
		at = mark
	}
	tp, sl, err := checkBracket(req, at, inst)
	if err != nil {
		if at != price {
			return out, fmt.Errorf("This limit is through the market, so it fills at once at about %.*f. %w",
				inst.PriceDp, at, err)
		}
		return out, err
	}

	out = domain.PlaceOrder{
		Symbol:        inst.Symbol,
		Side:          req.Side,
		Type:          req.Type,
		TriggerPrice:  trigger,
		Qty:           qty,
		ReduceOnly:    req.ReduceOnly,
		ClientOrderID: req.ClientOrderID,
		TakeProfit:    tp,
		StopLoss:      sl,
		Leverage:      lev,
	}
	if req.Type == domain.Limit {
		out.Price = price
	}
	return out, nil
}

// resolveSize turns whichever size the caller gave into base units.
func resolveSize(req Request, price float64, acct Account, lim Limits) (float64, error) {
	given := 0
	for _, v := range []float64{req.Qty, req.Notional, req.RiskPct} {
		if v > 0 {
			given++
		}
	}
	switch {
	case given == 0:
		return 0, errors.New("Enter a size for this order.")
	case given > 1:
		// Two sizings that disagree have no right answer, and picking one
		// silently is how an order ends up a different size than intended.
		return 0, errors.New("Enter a size, a value or a risk percentage, but only one of them.")
	}

	switch {
	case req.Qty > 0:
		return req.Qty, nil
	case req.Notional > 0:
		return req.Notional / price, nil
	default:
		if acct.Equity <= 0 {
			return 0, errors.New("Your balance is still loading, so a percentage cannot be sized yet. Please try again in a moment.")
		}
		if req.RiskPct > 100 {
			return 0, errors.New("That is more than your whole account.")
		}
		lev := float64(req.Leverage)
		if lev < 1 {
			lev = 1
		}
		return acct.Equity * (req.RiskPct / 100) * lev / price, nil
	}
}

func clampLeverage(want int, inst domain.Instrument, lim Limits) (int, error) {
	if want <= 0 {
		want = 1
	}
	max := lim.MaxLeverage
	if inst.MaxLeverage > 0 && (max == 0 || inst.MaxLeverage < max) {
		max = inst.MaxLeverage
	}
	if max <= 0 {
		max = MaxLeverageFallback
	}
	if want > max {
		return 0, fmt.Errorf("The most leverage this market allows here is %dx.", max)
	}
	return want, nil
}

func checkNotional(notional float64, lev int, acct Account, lim Limits) error {
	cap := lim.MaxNotional
	if cap <= 0 {
		cap = MaxNotionalDefault
	}
	if notional > cap {
		return fmt.Errorf("That order is worth %.2f, over the %.0f limit on a single order.",
			notional, cap)
	}
	// The venue's own ceiling at this multiplier, the maximum position at the
	// current leverage. Refused here
	// with the number, rather than sent to come back as a code.
	if most := domain.PositionCap(lim.Ladder, lev); most > 0 && notional+lim.Held > most {
		if lim.Held > 0 {
			return fmt.Errorf("At %dx the largest position on this market is %.0f %s, and you already hold %.0f.",
				lev, most, orQuote(acct.Asset), lim.Held)
		}
		return fmt.Errorf("At %dx the largest position on this market is %.0f %s.",
			lev, most, orQuote(acct.Asset))
	}
	// Nothing at all in the asset this market margins in, and the venue said so
	// rather than us guessing. Refused here rather than sent, because a venue
	// rejection reads as a fault in the terminal, and this one has a plain
	// cause the reader can act on.
	if acct.Read && acct.Free <= 0 {
		return fmt.Errorf("You have no %s available to margin this order with. Deposit first.",
			orQuote(acct.Asset))
	}
	if acct.Free > 0 {
		affordable := acct.Free * float64(lev)
		if notional > affordable {
			return fmt.Errorf("This order needs %.2f %s of buying power, and you have %.2f at %dx. Lower the size or raise the leverage.",
				notional, orQuote(acct.Asset), affordable, lev)
		}
	}
	return nil
}

// checkBracket makes sure the target and stop are on the correct sides.
//
// The same rule the chart enforces when a level is dragged, so the two cannot
// disagree: a stop above the entry on a long is not a stop, it is a guaranteed
// loss taken instantly.
func checkBracket(req Request, entry float64, inst domain.Instrument) (tp, sl float64, err error) {
	tp, sl = req.TakeProfit, req.StopLoss
	if tp <= 0 && sl <= 0 {
		return 0, 0, nil
	}
	if req.ReduceOnly {
		return 0, 0, errors.New("An order that closes a position cannot carry its own TP or SL.")
	}

	if tp > 0 {
		tp = roundToTick(tp, inst.TickSize)
	}
	if sl > 0 {
		sl = roundToTick(sl, inst.TickSize)
	}

	// Far enough from the entry to be a level rather than a rounding artefact.
	gap := math.Max(inst.TickSize, math.Abs(entry)*1e-6)

	if req.Side == domain.Buy {
		if tp > 0 && tp <= entry+gap {
			return 0, 0, errors.New("On a long, the target has to be above the entry.")
		}
		if sl > 0 && sl >= entry-gap {
			return 0, 0, errors.New("On a long, the stop has to be below the entry.")
		}
	} else {
		if tp > 0 && tp >= entry-gap {
			return 0, 0, errors.New("On a short, the target has to be below the entry.")
		}
		if sl > 0 && sl <= entry+gap {
			return 0, 0, errors.New("On a short, the stop has to be above the entry.")
		}
	}
	return tp, sl, nil
}

func roundToTick(v, tick float64) float64 {
	if tick <= 0 {
		return v
	}
	return math.Round(v/tick) * tick
}

func floorToStep(v, step float64) float64 {
	if step <= 0 {
		return v
	}
	// The epsilon matters: 0.3/0.1 is 2.9999999999999996 in binary floating
	// point, and a bare Floor turns a valid 0.3 into 0.2.
	return math.Floor(v/step+1e-9) * step
}

// smallestQty is the least an order on this market can be, in base units: the
// minimum size, one lot step, and enough whole steps to be worth the minimum
// value at this price, whichever is largest.
func smallestQty(inst domain.Instrument, price float64) float64 {
	q := math.Max(inst.MinQty, inst.StepSize)
	if inst.MinNotional > 0 && price > 0 {
		need := inst.MinNotional / price
		if inst.StepSize > 0 {
			// Up to a whole step. The epsilon is floorToStep's the other way
			// round: 50 at 50,000 is exactly one step and must not become two.
			need = math.Ceil(need/inst.StepSize-1e-9) * inst.StepSize
		}
		q = math.Max(q, need)
	}
	return q
}

// belowMinimum is the refusal for an order under the smallest this market
// takes.
func belowMinimum(inst domain.Instrument, worth float64) error {
	return fmt.Errorf("The order value cannot be less than %s %s.",
		moneyUp(worth), orQuote(inst.Quote))
}

// moneyUp states a minimum rounded up, never to nearest.
//
// The figure is a promise that an order of that value goes through, and 74.99
// on a 75.00 floor breaks it. Whole units from ten up, which also leaves a
// little room for a price that ticks up between reading the number and typing
// it, since one step is worth more the higher the price.
func moneyUp(v float64) string {
	switch {
	case v >= 10:
		return strconv.FormatFloat(math.Ceil(v-1e-6), 'f', -1, 64)
	case v >= 1:
		return strconv.FormatFloat(math.Ceil(v*100-1e-6)/100, 'f', -1, 64)
	}
	return strconv.FormatFloat(v, 'g', 6, 64)
}

func orQuote(q string) string {
	if q == "" {
		return "USDT"
	}
	return strings.ToUpper(q)
}

// ParseSide turns the UI's language into the venues'.
//
// The chart says long and short; every exchange says buy and sell. Translating
// once, here, is why nothing below this line carries both vocabularies.
func ParseSide(s string) (domain.Side, error) {
	switch strings.ToLower(strings.TrimSpace(s)) {
	case "long", "buy":
		return domain.Buy, nil
	case "short", "sell":
		return domain.Sell, nil
	}
	return "", fmt.Errorf("Unknown side %q. Choose long or short.", s)
}
