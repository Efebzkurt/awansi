package account

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/pool"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// idleGrace is how long a private connection stays up with nobody attached.
//
// Longer than the market feed's forty-five seconds, deliberately. A private
// socket costs a signed handshake and a full reconciliation to rebuild, and the
// thing that closes it here is somebody switching browser tabs, which they do
// constantly and mean nothing by.
//
// Ten minutes rather than two because rebuilding also throws away the venue's
// symbol map and loads it again from scratch, see Trader.Warm. At two
// minutes, a user who read the news and came back was paying for that a second
// time, and paying for it in the one place it shows: the header, which has
// nothing to say until the first balance lands.
const idleGrace = 10 * time.Minute

// AccountChooser is a trader whose key reads more than one account, told
// which to trade: "" for its own choice. Propr's, where one key holds every
// challenge. The choice is the credential's (store.Credential.Account).
type AccountChooser interface {
	UseAccount(id string)
}

// Hub hands out one private connection per user per venue.
//
// The same refcount-and-grace shape as feed.Registry, and that symmetry is
// worth more than any cleverness: the failure modes are already understood, and
// the two halves of the terminal are read by the same person.
//
// The important difference is what is shared. Market feeds are shared by
// everybody because the data is public. These are shared only across one user's
// own tabs, and the key includes the user id so there is no arrangement of
// arguments that hands one person another's connection.
type Hub struct {
	ctx     context.Context
	store   *store.Store
	keys    *secrets.Keyring
	log     *slog.Logger
	sandbox bool

	// The refcount, the grace and the eviction, which this shares with
	// feed.Registry. The symmetry below was already deliberate; see
	// internal/pool, where it is now one implementation rather than two.
	accounts *pool.Pool[Key, *Account]

	// build opens one live account: read the credential, decrypt it, connect.
	//
	// A field rather than a call to the method below, for the same reason the
	// server holds its hub lookup as one, the refcounting and the idle grace
	// around it are the part that decides when somebody's private stream is
	// closed, and they cannot be asked anything while opening one needs a
	// Postgres and a real exchange. NewHub is the only thing that assigns it.
	build func(Key) (*Account, error)

	// grace is idleGrace, held as a field so a test can watch the eviction
	// rather than wait ten minutes for it. Nothing in a running daemon changes
	// it.
	grace time.Duration

	// serve is the goroutine one live account gets: its private stream, its
	// reconcile loop, and closing the trader when both are done.
	//
	// The last of the three seams, and the same reason as the others. What the
	// tests here are about is the refcounting and the idle grace around a
	// connection, not the connection, and the real goroutine dials an
	// exchange with whatever credentials it was handed.
	serve func(context.Context, *Account)
}

func NewHub(ctx context.Context, st *store.Store, keys *secrets.Keyring, sandbox bool, log *slog.Logger) *Hub {
	if log == nil {
		log = slog.Default()
	}
	h := &Hub{ctx: ctx, store: st, keys: keys, sandbox: sandbox, log: log}
	h.build = h.open
	h.grace = idleGrace
	h.serve = func(ctx context.Context, a *Account) {
		a.run(ctx)
		_ = a.trader.Close()
	}
	h.start()
	return h
}

// start builds the pool from the seams above. Called again by a test that has
// replaced one of them.
func (h *Hub) start() {
	h.accounts = pool.New(h.ctx, pool.Config[Key, *Account]{
		Grace: h.grace,
		Build: func(k Key) (*Account, error) { return h.build(k) },
		Serve: func(ctx context.Context, _ Key, a *Account) { h.serve(ctx, a) },
		// The loser of a race opened a credential and connected with it, so it
		// has a socket of its own to close.
		Discard: func(a *Account) { _ = a.trader.Close() },
		Opened: func(k Key) {
			h.log.Info("private stream started", "user", k.UserID, "venue", k.Venue)
		},
		Evicted: func(k Key) {
			h.log.Info("private stream stopped, idle", "user", k.UserID, "venue", k.Venue)
		},
		Dropped: func(k Key) {
			h.log.Info("private stream dropped", "user", k.UserID, "venue", k.Venue)
		},
	})
}

// Acquire returns the live account for a user's venue, starting it if nothing
// holds it yet. The returned release function must be called exactly once.
func (h *Hub) Acquire(k Key) (*Account, func(), error) {
	if k.UserID == uuid.Nil || k.Venue == "" {
		return nil, nil, errors.New("account: a connection needs a user and a venue")
	}
	return h.accounts.Acquire(k)
}

// build decrypts a credential and opens a trader with it.
func (h *Hub) open(k Key) (*Account, error) {
	ctx, cancel := context.WithTimeout(h.ctx, 30*time.Second)
	defer cancel()

	cred, err := h.store.Credential(ctx, k.UserID, k.Venue)
	if err != nil {
		return nil, err
	}
	if cred.Status == store.CredRevoked {
		return nil, fmt.Errorf("your %s key has been revoked; reconnect it", k.Venue)
	}

	// The AAD is built from the row itself, so a row that has been moved
	// between accounts fails here rather than opening under the wrong user.
	sec, err := h.keys.OpenSecret(cred.Sealed, cred.AAD())
	if err != nil {
		// Deliberately not the underlying error: it distinguishes a wrong user
		// from a wrong venue, which is a detail no caller needs and an
		// attacker would like.
		h.log.Error("a stored credential would not decrypt",
			"user", k.UserID, "venue", k.Venue, "err", err)
		return nil, fmt.Errorf("your %s key could not be read; reconnect it", k.Venue)
	}

	trader, err := venues.Trader(k.Venue, sec, h.sandbox, h.log)
	if err != nil {
		return nil, err
	}
	// Which account under the key, where a key reads more than one (Propr's
	// challenges). Set before anything trades, so what fires with no tab
	// open trades the account the page shows.
	if u, ok := trader.(AccountChooser); ok {
		u.UseAccount(cred.Account)
	}
	return newAccount(k, trader, h.store, h.log), nil
}

// Serving reports whether a is still the account open for k. False once it has
// been dropped, when a key saved over it or taken away closed it, and a holder
// that finds so lets go and acquires the one that replaced it.
func (h *Hub) Serving(k Key, a *Account) bool {
	cur, ok := h.accounts.Current(k)
	return ok && cur == a
}

// Live lists the connections currently held, for diagnostics.
func (h *Hub) Live() []Key { return h.accounts.Keys() }

// Balances reads every venue this user has connected.
//
// This is what makes the header's total real. Each venue is asked in parallel,
// because three sequential signed round trips is most of a second and this runs
// on a page load.
//
// A venue that fails is reported rather than dropped. A missing row reads as
// zero and a total that quietly loses a venue is worse than one that says which
// venue it could not reach.
// fresh asks the venue again rather than answering from the connection's own
// last reading. What it is for is the refresh beside the figure in the header:
// a button that says it is refetching has to refetch, or it is a spinner.
func (h *Hub) Balances(ctx context.Context, userID uuid.UUID, venues []domain.Venue,
	fresh bool) []domain.VenueBalance {
	out := make([]domain.VenueBalance, len(venues))
	var wg sync.WaitGroup

	for i, v := range venues {
		wg.Add(1)
		go func(i int, v domain.Venue) {
			defer wg.Done()
			acct, release, err := h.Acquire(Key{UserID: userID, Venue: v})
			if err != nil {
				out[i] = domain.VenueBalance{Venue: v, Error: err.Error(), Stale: true,
					AtMS: time.Now().UnixMilli()}
				return
			}
			defer release()

			// The stream keeps this current, so a connection already up answers
			// without a round trip at all.
			if snap := acct.Snapshot(); !fresh && snap.Balance.AtMS > 0 {
				out[i] = snap.Balance
				return
			}
			bal, err := acct.trader.Balance(ctx)
			if err != nil {
				out[i] = domain.VenueBalance{Venue: v, Error: err.Error(), Stale: true,
					AtMS: time.Now().UnixMilli()}
				return
			}
			out[i] = bal
		}(i, v)
	}

	wg.Wait()
	return out
}

// Drop tears a connection down immediately, whoever is holding it.
//
// Disconnecting an exchange withdraws permission to use that key, and a live
// private socket is still authenticated with it. Waiting for the idle grace
// would mean the key kept working for two minutes after the user revoked it.
func (h *Hub) Drop(k Key) { h.accounts.Drop(k) }

// Census is how many accounts are resident and how many of those a tab is
// watching, for the per-minute usage line. Only watched accounts poll.
func (h *Hub) Census() (resident, watched int) {
	for _, k := range h.accounts.Keys() {
		a, ok := h.accounts.Current(k)
		if !ok || a == nil {
			continue
		}
		resident++
		if a.watched() {
			watched++
		}
	}
	return resident, watched
}
