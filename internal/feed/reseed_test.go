package feed

import (
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// pacedMarket is a venue whose candles cost enough to be asked for less often.
type pacedMarket struct {
	scriptedMarket
	every time.Duration
}

func (m *pacedMarket) ReseedEvery() time.Duration { return m.every }

// On Hyperliquid a candle request is twenty of the IP's 1200 a minute, and the
// six intervals every thirty seconds were 240 a minute for each charted coin:
// two coins and the range history behind them waited up to 25 seconds a
// request. A venue that says how often it can afford the repair gets that.
func TestTheReseedRunsAsOftenAsTheVenueCanAfford(t *testing.T) {
	if got := reseedPeriod(&scriptedMarket{}); got != reseedEvery {
		t.Errorf("a venue that says nothing reseeds every %v, want %v", got, reseedEvery)
	}
	if got := reseedPeriod(&pacedMarket{every: 5 * time.Minute}); got != 5*time.Minute {
		t.Errorf("a paced venue reseeds every %v, want 5m", got)
	}
	if got := reseedPeriod(&pacedMarket{}); got != reseedEvery {
		t.Errorf("a venue that answers zero reseeds every %v, want %v", got, reseedEvery)
	}
}

// What the reseed repairs is what a dropped socket lost, so a socket that comes
// back asks for one straight away rather than leaving the bars short until the
// next tick, which on a paced venue is minutes off. Opening the first time
// does not: Run reseeds on the way in.
func TestASocketThatComesBackAsksForAReseed(t *testing.T) {
	f := feedOn(&scriptedMarket{})
	f.noteState(wsconn.StateConnecting)
	f.noteState(wsconn.StateOpen)
	if asked(f) {
		t.Fatal("the first open asked for a reseed")
	}
	f.noteState(wsconn.StateClosed)
	f.noteState(wsconn.StateConnecting)
	f.noteState(wsconn.StateOpen)
	if !asked(f) {
		t.Fatal("a socket back from a drop did not ask for a reseed")
	}
	if asked(f) {
		t.Fatal("one reconnect asked twice")
	}
}

func asked(f *Feed) bool {
	select {
	case <-f.reseedSoon:
		return true
	default:
		return false
	}
}
