// Package account holds one private exchange connection per user per venue and
// turns what it says into events the browser can trust.
//
// This is where "confirm from the exchange, not from our chart" is implemented.
// Nothing here infers an outcome from a price: an order is accepted when the
// venue acknowledges it, filled when the venue reports a fill, and a stop is hit
// when the venue says so. The chart is a picture of the market, and a picture is
// not evidence about an account.
//
// Two disciplines carry over from internal/feed, because they were right there
// for the same reasons:
//
//   - Persist, then fan out. The database is the record and the socket is only
//     the notification, so a tab that was closed when a fill arrived still sees
//     it on reload.
//   - Admit the gap. A private socket drops like any other, and whatever
//     happened while it was down is never redelivered. The reconciler repairs
//     from REST and the UI is told the stream was interrupted rather than being
//     shown stale state as current.
package account

import (
	"log/slog"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/google/uuid"
)

// Key names one private connection.
type Key struct {
	UserID uuid.UUID
	Venue  domain.Venue
}

// reconcileIdle is how often an account a tab is watching is read through.
//
// Slow, because nothing on screen waits for it any more. The browser reads the
// account from the venue itself and draws what it hears, see
// domain.AccountSource. What a pass is for now is the ledger and the history:
// settling orders that ended, recording fills, the net under every bracket.
// The orders that matter are read the moment the browser sees them end, see
// Account.Observe, and the entries waiting for a fill are watched by package
// armed. One server IP carries every user's reads, and a pass is about eighty
// weight of the 1200 a minute it is allowed: every thirty seconds, twenty
// open tabs filled it.
//
// reconcileFirst is where a pass that could not read the account starts
// retrying, doubling from there up to reconcileIdle.
// A var so a test can run the loop in milliseconds.
var reconcileIdle = 5 * time.Minute

const reconcileFirst = 3 * time.Second

// Snapshot is everything a newly attached tab needs to draw the account.
type Snapshot struct {
	Venue     domain.Venue        `json:"venue"`
	Balance   domain.VenueBalance `json:"balance"`
	Positions []domain.Position   `json:"positions"`
	Orders    []domain.Order      `json:"orders"`
	State     domain.StreamState  `json:"state"`
}

// Account is one user's live connection to one venue.
type Account struct {
	key    Key
	trader exchange.Trader
	// store is narrowed to what an account writes and reads back. See ledger.go.
	store ledger
	log   *slog.Logger

	mu        sync.RWMutex
	balance   domain.VenueBalance
	positions map[domain.Symbol]domain.Position
	orders    map[string]domain.Order
	state     domain.StreamState

	// The venue's leverage ladder, which needs a signature to read.
	levTiers map[domain.Symbol][]domain.LeverageTier
	levAt    time.Time

	// How each market is set up, cross or isolated and at what leverage, which
	// also needs a signature. Per symbol because that is the scope the venue
	// gives both, and one reading because one request answers both.
	settings   map[domain.Symbol]domain.MarketSetting
	settingsAt time.Time

	subMu sync.RWMutex
	subs  map[chan domain.AccountEvent]struct{}
	// wake tells a reconcile loop waiting for a tab that one has subscribed.
	wake chan struct{}

	// When the account was last read for a decision. See Fresh.
	fresh freshState

	// What the venue last said about this key, so the status column is written
	// on a change rather than on every pass, see noteCredential.
	credMu     sync.Mutex
	credStatus string

	// The history archive: what a pass asks the exchange, where it writes, and
	// one pass at a time. See history.go. Either may be nil in a test, and
	// then there is no history and no fill repair.
	reads   historyReads
	archive archive
	hist    historyState
}

func newAccount(k Key, t exchange.Trader, st ledger, log *slog.Logger) *Account {
	a := &Account{
		key: k, trader: t, store: st,
		log:       log.With("user", k.UserID, "venue", k.Venue),
		positions: make(map[domain.Symbol]domain.Position),
		orders:    make(map[string]domain.Order),
		subs:      make(map[chan domain.AccountEvent]struct{}),
		wake:      make(chan struct{}, 1),
		state:     domain.StreamState{Venue: k.Venue},
	}
	// Only a real trader: a nil pointer in an interface is not a nil interface,
	// and every call through it would panic.
	if t != nil {
		a.reads = t
	}
	if ar, ok := st.(archive); ok {
		a.archive = ar
	}
	return a
}

// Trader is the credentialed client, for placing and cancelling.
func (a *Account) Trader() exchange.Trader { return a.trader }

// Touch says the account is about to change: an order was just sent. The next
// decision reads it again rather than trusting the last read, see Fresh.
func (a *Account) Touch() {
	a.markDirty()
}

// watched reports whether a tab is subscribed to this account.
func (a *Account) watched() bool {
	a.subMu.RLock()
	defer a.subMu.RUnlock()
	return len(a.subs) > 0
}

// Snapshot is the account as last known.
func (a *Account) Snapshot() Snapshot {
	a.mu.RLock()
	defer a.mu.RUnlock()

	out := Snapshot{Venue: a.key.Venue, Balance: a.balance, State: a.state}
	for _, p := range a.positions {
		out.Positions = append(out.Positions, p)
	}
	for _, o := range a.orders {
		out.Orders = append(out.Orders, o)
	}
	return out
}
