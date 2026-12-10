package trader

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// callTimeout bounds one request to the venue. This is how long a caller waits
// before being told the venue did not answer, which for an order means
// "unknown", not "failed".
const callTimeout = 20 * time.Second

// ErrNoAnswer means a request was sent and nothing came back in time.
//
// Distinct from a rejection, and the distinction is the whole point: a rejected
// order definitely did not happen, while one that timed out may well be resting
// on the book. The first can be retried and the second must never be.
var ErrNoAnswer = errors.New("the exchange did not answer in time")

type Trader struct {
	venue domain.Venue
	hl    *hlClient
	log   *slog.Logger

	mu      sync.RWMutex
	markets map[domain.Symbol]market
	loaded  bool

	// Leverage already set per symbol, so an unchanged value is not re-sent on
	// every order. Venues reject a leverage change while a position is open,
	// and the rejection would take the order down with it.
	leverage map[domain.Symbol]int

	// Margin mode already set per symbol, for the same reason and with the same
	// rejection behind it.
	marginType map[domain.Symbol]string

	// The Hyperliquid account's mode, unified or not, as last read, and when.
	// See hlAccountMode.
	hlMu     sync.Mutex
	hlMode   string
	hlModeAt time.Time

	// fills is the last account-wide fill read, for the venue whose fill
	// history cannot be asked for by symbol. See hlMyTrades.
	fillsMu sync.Mutex
	fills   fillMemo

	// hlHist is a pass's account-wide history reads. See hlHistory.
	hlHist hlHistory

	// One lock per market for changing its targets and stops. See legsTurn.
	legsMu    sync.Mutex
	legsLocks map[domain.Symbol]*sync.Mutex

	// The last answer about whether the venue still accepts this key, for the
	// venue where reading the account does not prove it. See KeyProblem.
	keyMu   sync.Mutex
	keyAt   time.Time
	keyBad  bool
	keyNote string
}

// New builds a trader for one user's credential on one venue.
func New(v domain.Venue, sec secrets.Secret, sandbox bool, log *slog.Logger) (*Trader, error) {
	if log == nil {
		log = slog.Default()
	}
	if v != domain.Hyperliquid {
		return nil, fmt.Errorf("%s cannot be traded from this terminal", v)
	}
	hl, err := newHLClient(sec, sandbox)
	if err != nil {
		return nil, err
	}
	return &Trader{
		venue: v, hl: hl, log: log.With("venue", v),
		markets:    make(map[domain.Symbol]market),
		leverage:   make(map[domain.Symbol]int),
		marginType: make(map[domain.Symbol]string),
	}, nil
}

// Every method the rest of the terminal calls, checked here.
var _ exchange.Trader = (*Trader)(nil)

func (t *Trader) Venue() domain.Venue { return t.venue }

// Close releases the trader. Every request it makes is bounded by its own
// context, so there is nothing held open to stop.
func (t *Trader) Close() error { return nil }

func (t *Trader) call(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, callTimeout)
}
