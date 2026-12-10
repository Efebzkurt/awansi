// Folding trades into a forming candle, and the turnover the chart's VWAP needs.
//
// Offline and deterministic. Translated from the Python research code's bar
// tests, whose framing is worth keeping: the interesting property is not the
// OHLC, that is
// four comparisons, but that quote turnover accumulates alongside volume,
// because their ratio is the price the bar actually traded at and the whole
// VWAP line rests on it.
package candles

import (
	"math"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

const step5m = int64(300_000)

func approx(t *testing.T, name string, got, want float64) {
	t.Helper()
	if math.Abs(got-want) > 1e-9 {
		t.Errorf("%s = %v, want %v", name, got, want)
	}
}

func mustNew(t *testing.T, iv domain.Interval) *Aggregator {
	t.Helper()
	a, err := New(iv)
	if err != nil {
		t.Fatalf("New(%s): %v", iv, err)
	}
	return a
}

func TestUnknownIntervalIsRefusedAtConstruction(t *testing.T) {
	if _, err := New(domain.Interval("7m")); err == nil {
		t.Fatal("expected an error for interval 7m")
	}
}

// The point of carrying turnover at all. Two trades at 100 for 9 and one at 130
// for 1: weighted by quantity the bar traded at 103, not at the 115 midpoint of
// its prices. That is the number a VWAP line has to show, price spent almost
// all of this bar at 100 and touched 130 once.
func TestFoldedTradesGiveTheVolumeWeightedPriceNotTheMean(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 9.0, 10)
	a.Add(130.0, 1.0, 20)

	b := a.Forming()
	approx(t, "volume", b.Volume, 10.0)
	approx(t, "quoteVolume", b.QuoteVolume, 9*100.0+1*130.0)
	approx(t, "vwap", b.QuoteVolume/b.Volume, 103.0)
}

// Seed then tick is the normal running state, and the two have to compose, a
// seed that reset turnover would drop the part of the candle that traded before
// we connected, which is exactly what seeding exists to recover.
func TestATradeAfterASeedAddsToTheExchangeTurnover(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Seed(Bar{OpenMS: 0, Open: 100, High: 110, Low: 90, Close: 105,
		Volume: 2.0, QuoteVolume: 210.0, Trades: 7})
	a.Add(120.0, 1.0, 100)

	approx(t, "volume", a.Forming().Volume, 3.0)
	approx(t, "quoteVolume", a.Forming().QuoteVolume, 330.0)
}

func TestSeedingClearsTickOnly(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 1.0, 10)
	if !a.Forming().TickOnly {
		t.Fatal("a bar built from ticks alone should be TickOnly")
	}
	a.Seed(Bar{OpenMS: 0, Volume: 2.0, QuoteVolume: 210.0})
	if a.Forming().TickOnly {
		t.Fatal("a seeded bar came from REST and is not TickOnly")
	}
}

// Turnover is per bar, not cumulative. Carrying it across a boundary would make
// every session's VWAP drift further from price as the day went on.
func TestANewBarStartsItsTurnoverFromZero(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 5.0, 10)
	a.Add(200.0, 1.0, step5m+10)

	if got := a.Forming().OpenMS; got != step5m {
		t.Errorf("forming bar opened at %d, want %d", got, step5m)
	}
	approx(t, "forming quoteVolume", a.Forming().QuoteVolume, 200.0)

	rolled := a.DrainRolled()
	if len(rolled) != 1 {
		t.Fatalf("expected 1 rolled bar, got %d", len(rolled))
	}
	approx(t, "rolled quoteVolume", rolled[0].QuoteVolume, 500.0)
}

func TestDrainRolledEmptiesTheBuffer(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 5.0, 10)
	a.Add(200.0, 1.0, step5m+10)

	if len(a.DrainRolled()) != 1 {
		t.Fatal("first drain should yield the rolled bar")
	}
	if got := a.DrainRolled(); len(got) != 0 {
		t.Fatalf("second drain should be empty, got %d", len(got))
	}
}

// Seeding from a candle nobody traded in must not invent one. Zero over zero is
// where the chart carries the last VWAP forward instead.
func TestABarWithNoTradesHasNoTurnoverToReport(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Seed(Bar{OpenMS: 0, Volume: 0, QuoteVolume: 0, Trades: 0})

	b := a.Forming()
	approx(t, "volume", b.Volume, 0)
	approx(t, "quoteVolume", b.QuoteVolume, 0)
}

func TestJunkTradesAreIgnored(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(0, 1.0, 10)    // a zero-price filler frame
	a.Add(-5.0, 1.0, 10) // never observed, but the guard is one comparison
	a.Add(100.0, -1.0, 10)
	if a.Forming() != nil {
		t.Fatal("junk trades should not have started a bar")
	}
}

// Late delivery, or a clock that moved. Dropping the trade beats rewriting a
// bar that has already been reported as closed.
func TestATradeStampedBeforeTheCurrentBarIsDropped(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 1.0, step5m+10) // opens the second bar
	before := *a.Forming()

	a.Add(999.0, 50.0, 10) // stamped inside the first bar

	if got := *a.Forming(); got != before {
		t.Errorf("late trade mutated the forming bar:\n got %+v\nwant %+v", got, before)
	}
	if n := len(a.DrainRolled()); n != 0 {
		t.Errorf("late trade produced %d rolled bars, want 0", n)
	}
}

// Without RollTo, a market that stops trading leaves the last bar looking
// current forever, because only a trade would have rolled it.
func TestRollToClosesAQuietBar(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 1.0, 10)

	a.RollTo(step5m - 1)
	if a.Forming() == nil {
		t.Fatal("rolled inside its own bar")
	}

	a.RollTo(step5m + 1)
	if a.Forming() != nil {
		t.Fatal("bar should have closed once the clock passed its boundary")
	}
	if n := len(a.DrainRolled()); n != 1 {
		t.Fatalf("expected 1 rolled bar, got %d", n)
	}
}

func TestOHLCTracksExtremesAndLastPrice(t *testing.T) {
	a := mustNew(t, domain.I5m)
	for _, p := range []float64{100, 130, 70, 90} {
		a.Add(p, 1.0, 10)
	}
	b := a.Forming()
	approx(t, "open", b.Open, 100)
	approx(t, "high", b.High, 130)
	approx(t, "low", b.Low, 70)
	approx(t, "close", b.Close, 90)
	if b.Trades != 4 {
		t.Errorf("trades = %d, want 4", b.Trades)
	}
}

// The case the Python never had, because the research store held nothing
// coarser than 1h. A weekly bar must open on Monday 00:00 UTC; naive floor
// division opens it on a Thursday.
func TestWeeklyBarsOpenOnMonday(t *testing.T) {
	a := mustNew(t, domain.I1w)
	at, err := time.Parse(time.RFC3339, "2026-08-21T14:37:42Z") // a Friday
	if err != nil {
		t.Fatal(err)
	}
	a.Add(100.0, 1.0, at.UnixMilli())

	open := time.UnixMilli(a.Forming().OpenMS).UTC()
	if open.Weekday() != time.Monday {
		t.Errorf("weekly bar opened on %s at %s, want Monday",
			open.Weekday(), open.Format(time.RFC3339))
	}
	if want := "2026-08-17T00:00:00Z"; open.Format(time.RFC3339) != want {
		t.Errorf("weekly bar opened at %s, want %s", open.Format(time.RFC3339), want)
	}
}

// Seed takes a timestamp from a REST row, which is already a boundary on every
// venue, but normalising it here means a caller that passes a mid-candle time
// cannot silently create a bar off the grid that every later trade then rolls.
func TestSeedNormalisesItsOpenTimeToTheGrid(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Seed(Bar{OpenMS: step5m + 12_345, Close: 100})
	if got := a.Forming().OpenMS; got != step5m {
		t.Errorf("seeded open time = %d, want %d", got, step5m)
	}
}

// A candle must be reported closed exactly once.
//
// Found by watching live BTCUSDT with an awansictl command that has since been
// removed: the 10:40 bar closed with 3791 trades and then closed three more
// times with 16, 9 and 11. RollTo
// releases the bar the moment the local clock passes the boundary, but exchange
// timestamps trail the local clock by the frame's flight time, so trades
// stamped inside the closed window keep arriving. With no bar held they opened
// a fresh one back at the old boundary, which rolled again.
func TestALateTradeCannotReopenAClosedBar(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 5.0, 10)

	a.RollTo(step5m + 1) // local clock crosses the boundary
	if got := len(a.DrainRolled()); got != 1 {
		t.Fatalf("expected 1 rolled bar, got %d", got)
	}

	// A trade still stamped inside the bar that just closed.
	a.Add(101.0, 1.0, step5m-5)

	if a.Forming() != nil {
		t.Fatal("a late trade reopened a bar that was already reported closed")
	}
	a.RollTo(step5m * 3)
	if got := len(a.DrainRolled()); got != 0 {
		t.Fatalf("the closed bar was reported %d extra times", got)
	}
}

// The guard must not block the next bar, only the closed one.
func TestATradeInTheNextBarStillOpensItAfterARoll(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 5.0, 10)
	a.RollTo(step5m + 1)
	a.DrainRolled()

	a.Add(101.0, 1.0, step5m+50)

	if a.Forming() == nil {
		t.Fatal("a trade in the new bar should have opened it")
	}
	if got := a.Forming().OpenMS; got != step5m {
		t.Errorf("new bar opened at %d, want %d", got, step5m)
	}
}

// The same protection when the roll happens because a trade crossed the
// boundary rather than because the clock did.
func TestALateTradeAfterATradeDrivenRollIsDropped(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Add(100.0, 5.0, 10)
	a.Add(200.0, 1.0, step5m+10) // rolls bar 0, opens bar 1
	a.DrainRolled()

	before := *a.Forming()
	a.Add(999.0, 50.0, 20) // stamped back in bar 0

	if got := *a.Forming(); got != before {
		t.Errorf("late trade mutated the forming bar:\n got %+v\nwant %+v", got, before)
	}
	if got := len(a.DrainRolled()); got != 0 {
		t.Errorf("late trade produced %d rolled bars, want 0", got)
	}
}

// A reseed must never shrink the candle the chart has already been shown.
//
// This is the bug behind "the wick was there, then it was not, then it was
// again". reseedAll runs every thirty seconds and hands Seed the exchange's own
// forming candle. That candle was computed before the HTTP call was answered,
// so every trade that arrived over the socket during the round trip is newer
// than it. Replacing the local bar with it threw those away: the high dropped
// back to whatever REST had settled, the live price marker was left sitting
// above the candle it belongs to, and the next reseed, by then holding the
// print, put it back. Nothing was wrong with the market; the bar was told to
// forget.
//
// High and low only ever move outward within one candle, and volume, turnover
// and trade count only ever go up, so the repair is the same in both
// directions: whichever source is further along wins each field. That fixes the
// gap REST exists to fix, a socket that dropped frames leaves the local bar
// short, and REST is ahead, without the local bar losing what REST has not
// caught up to yet.
func TestSeedingNeverShrinksTheBarAlreadyShown(t *testing.T) {
	a := mustNew(t, domain.Interval("5m"))

	// The exchange's candle, as REST answered it a moment ago.
	a.Seed(Bar{
		OpenMS: 0, Open: 100, High: 104, Low: 99, Close: 103,
		Volume: 10, QuoteVolume: 1030, Trades: 5,
	})

	// A spike prints while the next REST call is in flight.
	a.Add(108, 2, step5m/2)
	a.Add(101, 1, step5m/2+1)

	// That call answers with a candle computed before the spike.
	a.Seed(Bar{
		OpenMS: 0, Open: 100, High: 104, Low: 99, Close: 103,
		Volume: 10, QuoteVolume: 1030, Trades: 5,
	})

	b := a.Forming()
	if b == nil {
		t.Fatal("no forming bar after seeding")
	}
	approx(t, "high", b.High, 108)
	approx(t, "low", b.Low, 99)
	approx(t, "close", b.Close, 101)
	approx(t, "volume", b.Volume, 13)
	if b.Trades != 7 {
		t.Errorf("trades = %d, want 7", b.Trades)
	}
}

// The gap REST is there to close, in the direction it was written for.
//
// A socket that dropped frames leaves the local bar short of the truth. REST
// comes back ahead on every cumulative field and wider on both extremes, and
// all of it has to land, this is the case the whole reseed exists for, and a
// merge that only ever kept local numbers would quietly break it.
func TestSeedingStillRepairsWhatTheSocketMissed(t *testing.T) {
	a := mustNew(t, domain.Interval("5m"))

	// All we saw was one trade in the middle of the range.
	a.Add(101, 1, step5m/2)

	a.Seed(Bar{
		OpenMS: 0, Open: 100, High: 106, Low: 97, Close: 105,
		Volume: 20, QuoteVolume: 2060, Trades: 12,
	})

	b := a.Forming()
	if b == nil {
		t.Fatal("no forming bar after seeding")
	}
	approx(t, "open", b.Open, 100)
	approx(t, "high", b.High, 106)
	approx(t, "low", b.Low, 97)
	approx(t, "close", b.Close, 105)
	approx(t, "volume", b.Volume, 20)
	approx(t, "turnover", b.QuoteVolume, 2060)
	if b.Trades != 12 {
		t.Errorf("trades = %d, want 12", b.Trades)
	}
	if b.TickOnly {
		t.Error("a seeded bar is no longer tick-only")
	}
}

// A seed for a different candle replaces rather than merges.
//
// Merging across a boundary would fold one candle's extremes into the next
// one's, which is a worse bar than either.
func TestSeedingADifferentCandleReplacesIt(t *testing.T) {
	a := mustNew(t, domain.Interval("5m"))

	a.Add(108, 2, step5m/2)

	a.Seed(Bar{
		OpenMS: step5m, Open: 100, High: 101, Low: 99, Close: 100,
		Volume: 3, QuoteVolume: 300, Trades: 2,
	})

	b := a.Forming()
	if b == nil {
		t.Fatal("no forming bar after seeding")
	}
	if b.OpenMS != step5m {
		t.Fatalf("openMS = %d, want %d", b.OpenMS, step5m)
	}
	approx(t, "high", b.High, 101)
	approx(t, "volume", b.Volume, 3)
}

// Taker volume: the part of a bar's volume whose aggressor bought, counted only
// from trades whose side the venue named, and only on a bar watched from its
// first trade.

func TestTakerVolumeIsCountedFromSidedTrades(t *testing.T) {
	a := mustNew(t, domain.I5m)
	// The first bar after connecting was already running, so it cannot know.
	a.AddSided(100, 1, 10, true)
	if a.Forming().TakerKnown {
		t.Fatal("a bar joined mid-way claimed to know its taker volume")
	}
	// The next one opened while we watched.
	a.AddSided(101, 2, step5m+1, true)
	a.AddSided(102, 3, step5m+2, false)
	a.AddSided(103, 4, step5m+3, true)
	b := a.Forming()
	if !b.TakerKnown {
		t.Fatal("a bar watched from its first trade does not know its taker volume")
	}
	approx(t, "taker buy", b.TakerBuy, 6)
	approx(t, "delta", 2*b.TakerBuy-b.Volume, 3)
}

func TestATradeWithNoSideLosesTheTakerVolume(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.AddSided(100, 1, 10, true)
	a.AddSided(100, 1, step5m+1, true)
	a.Add(100, 1, step5m+2)
	if a.Forming().TakerKnown {
		t.Fatal("a bar with an unsided trade in it still claims its taker volume")
	}
}

func TestSeedTakesTheVenueTakerVolumeAndTheLargerOfTwoCounts(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.Seed(Bar{OpenMS: 0, Open: 1, High: 1, Low: 1, Close: 1, Volume: 10, TakerBuy: 4, TakerKnown: true})
	a.AddSided(1, 2, 5, true)
	b := a.Forming()
	if !b.TakerKnown {
		t.Fatal("a seeded bar forgot its taker volume")
	}
	approx(t, "taker after a trade", b.TakerBuy, 6)
	// A later snapshot that has caught up with more than the socket saw.
	a.Seed(Bar{OpenMS: 0, Open: 1, High: 1, Low: 1, Close: 1, Volume: 20, TakerBuy: 9, TakerKnown: true})
	approx(t, "taker after a reseed", a.Forming().TakerBuy, 9)
}

func TestSeedWithoutTakerKeepsTheSocketCountOnlyIfItSawEverything(t *testing.T) {
	a := mustNew(t, domain.I5m)
	a.AddSided(1, 1, 10, true)
	a.AddSided(1, 3, step5m+1, true)
	// REST knows of more volume than the socket saw: the socket missed trades.
	a.Seed(Bar{OpenMS: step5m, Open: 1, High: 1, Low: 1, Close: 1, Volume: 5})
	if a.Forming().TakerKnown {
		t.Fatal("kept a taker count from a socket that missed trades")
	}

	b := mustNew(t, domain.I5m)
	b.AddSided(1, 1, 10, true)
	b.AddSided(1, 3, step5m+1, true)
	b.Seed(Bar{OpenMS: step5m, Open: 1, High: 1, Low: 1, Close: 1, Volume: 2})
	if !b.Forming().TakerKnown {
		t.Fatal("dropped a complete socket count because REST had none")
	}
	approx(t, "taker kept", b.Forming().TakerBuy, 3)
}
