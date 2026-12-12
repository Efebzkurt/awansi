// Package server exposes the feeds to the browser over one websocket per tab.
//
// The Python this replaces used server-sent events, which suited a read-only
// chart: one direction, plain HTTP, automatic reconnect. A terminal needs the
// browser to talk back, which symbols it is showing, which timeframes, and
// and which markets it is watching, so it is a websocket now. The other reason is
// cost: SSE pinned one OS thread per tab with a sleep in the handler.
package server

import (
	"context"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/credentials"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/coingecko"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/iconstore"
	"github.com/efebzkurt/awansi/internal/ratelimit"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trading"
	"github.com/efebzkurt/awansi/internal/ttlcache"
)

type Server struct {
	reg *feed.Registry
	log *slog.Logger

	// The all-market touch, for the watchlist and for the price every order is
	// sized against, keyed by venue.
	boards map[domain.Venue]*feed.Board

	// The mark on open positions nobody is charting, per venue, where the venue
	// serves it. See feed.NewMarkBoard. Empty until SetMarkBoards.
	marks map[domain.Venue]*feed.Board

	// auth is nil when the daemon runs with --auth=none, which serves public
	// market data and nothing else. Every account-aware path checks for nil
	// rather than assuming a user.
	auth *Auth

	// csp is built at startup, and again by SetAuth, because whether the page
	// may read Hyperliquid itself depends on whether this daemon has accounts.
	csp string

	// version is the build this daemon was cut from, shown in the corner of the
	// terminal. Set once at startup and read from every session afterwards, so
	// it is written before the listener opens and never again.
	version string
	// openURL opens a page in the user's browser; set by the desktop app
	// only. See desktop.go.
	openURL func(string) error

	// How many orders the account may send in a minute, and how hard the page
	// may lean on the endpoints that reach an exchange, see limits.go. The
	// venues limit this machine's IP, and a runaway tab spends that budget.
	orderRate  *ratelimit.Limiter
	publicRate *ratelimit.Limiter

	// inst is the symbol list per venue. exchangeInfo is a heavy call on every
	// exchange and the list changes when a listing does, not per request.
	inst *ttlcache.Cache[domain.Venue, []domain.Instrument]

	// The watchlist's two upstreams, both cached, see watchlist.go. The venue
	// answers what a coin costs and how far it has moved; CoinGecko answers what
	// it is called, what it ranks, and what its logo is. Neither is on the price
	// path, and neither failing costs the terminal anything else.
	cg    *coingecko.Client
	icons iconstore.Dir
	// hlIcons asks Hyperliquid's app for a builder market's picture, kept
	// under icons once fetched. See serveDexIcon.
	hlIcons *hyperliquid.Icons

	tick *ttlcache.Cache[domain.Venue, []domain.Ticker]

	// The 24h open per symbol, derived from tick whenever it is replaced.
	// Rebuilding five hundred entries four times a second to read twenty of
	// them is work with nothing to show for it. Written by the cache's onStore
	// hook, which is why it carries its own lock.
	opensMu sync.Mutex
	opens   map[domain.Venue]map[domain.Symbol]float64

	// The ranking, which has one entry and is keyed by nothing.
	coin *ttlcache.Cache[struct{}, []coingecko.Coin]

	// Settled funding rates per venue, symbol and day the history starts on.
	// See funding.go.
	funding *ttlcache.Cache[string, []domain.FundingEvent]

	// trading is the order path: placing, closing, amending, cancelling and
	// protecting, with no HTTP in it. Its account lookup and ledger are fields
	// that SetAuth fills in, and its price is markPrice, which reads the feed
	// boards this struct holds. See internal/trading.
	trading *trading.Service

	// creds is what happens to an exchange key, connected, checked and
	// forgotten. Set by SetAuth; the routes that reach it are not registered
	// on a daemon without accounts. See internal/credentials.
	creds *credentials.Service

	// hlPending is Hyperliquid agents minted and waiting for their wallet's
	// signature. See handleHyperliquidAgent.
	hlPending pendingAgents
	// hlApprove and hlConnect are what an approval sends to Hyperliquid and
	// how its agent is then stored. Nil in a running daemon, which uses
	// approveAtHyperliquid and connectNewAgent; set by tests, which have no
	// venue to ask.
	hlApprove func(ctx context.Context, p pendingAgent, req approveAgentRequest) error
	hlConnect func(ctx context.Context, u store.User, sec secrets.Secret) (store.Credential, error)

	// propr is whether this daemon serves Propr. See propr.go.
	propr bool
}

const instrumentTTL = 30 * time.Minute

func New(reg *feed.Registry, boards map[domain.Venue]*feed.Board, log *slog.Logger) *Server {
	if log == nil {
		log = slog.Default()
	}
	if boards == nil {
		boards = map[domain.Venue]*feed.Board{}
	}
	s := &Server{
		reg: reg, boards: boards, log: log,
		cg: coingecko.New(), icons: iconstore.Default(), hlIcons: hyperliquid.NewIcons(),
		csp:        buildCSP(false),
		orderRate:  ratelimit.New(maxOrdersPerMinute, time.Minute),
		publicRate: ratelimit.New(maxPublicPerMinute, time.Minute),
		inst:       ttlcache.New[domain.Venue, []domain.Instrument](instrumentTTL),
		tick:       ttlcache.New[domain.Venue, []domain.Ticker](tickerTTL),
		coin:       ttlcache.New[struct{}, []coingecko.Coin](coinTTL),
		funding:    ttlcache.New[string, []domain.FundingEvent](fundingTTL),
		opens:      make(map[domain.Venue]map[domain.Symbol]float64, 3),
	}

	// A nil ranking means the answer never really arrived, and holding one for
	// six hours would be holding a failure. This was the nil check inside the
	// old freshness test, said where it belongs.
	s.coin.CacheOK = func(l []coingecko.Coin) bool { return l != nil }

	// The background pass keeps a list only when it has rows in it, and leaves
	// the entry stale otherwise so the next tick tries again.
	s.tick.RefreshOK = func(l []domain.Ticker) bool { return len(l) > 0 }
	s.tick.OnStore = s.deriveOpens

	// Assigned rather than set in the literal because it is a method on the
	// value being built. See trading.MarkFunc for why the price is a seam at all.
	s.trading = trading.New(s.markPrice, s.instruments, log)
	return s
}

// board is the all-market ticker for one venue, or nil when this daemon does
// not carry that exchange.
func (s *Server) board(v domain.Venue) *feed.Board {
	if v == "" {
		v = venues.Default
	}
	return s.boards[v]
}

// SetMarkBoards attaches the mark boards. Called once from main before
// anything is served.
func (s *Server) SetMarkBoards(m map[domain.Venue]*feed.Board) { s.marks = m }

// markBoard is one venue's mark board, or nil where it has none.
func (s *Server) markBoard(v domain.Venue) *feed.Board {
	if v == "" {
		v = venues.Default
	}
	return s.marks[v]
}

// SetAuth turns on the account. Called once at startup, before Handler.
//
// The policy widens with it: the page reads the Hyperliquid account itself.
func (s *Server) SetAuth(a *Auth) {
	s.auth = a
	s.csp = buildCSP(true)
	// The one assignment of the account lookup in a running daemon.
	s.trading.Acquire = trading.HubAcquire(a.Hub)
	s.trading.Ledger = a.Store
	s.creds = &credentials.Service{
		Store: a.Store, Keys: a.Keyring, Hub: a.Hub, Log: s.log,
		Dial: func(v domain.Venue, sec secrets.Secret) (credentials.Checker, error) {
			t, err := venues.Trader(v, sec, a.Sandbox, s.log)
			if err != nil {
				return nil, err
			}
			return t, nil
		},
	}
}

// buildCSP assembles the policy.
//
// frame-ancestors is the line that matters most here: a terminal that can be
// framed can be clickjacked, and the thing being clicked sends orders.
func buildCSP(accounts bool) string {
	connect := "'self'"
	if accounts {
		// Hyperliquid, which the page reads the account from itself: see
		// domain.AccountSource. Both networks, because one policy serves a
		// daemon on either and the source frame says which.
		connect += " " + hyperliquidHosts
	}
	return "default-src 'self'; " +
		"script-src 'self'; " +
		"img-src 'self' data:; " +
		"style-src 'self' 'unsafe-inline'; font-src 'self' data:; " +
		"connect-src " + connect + "; " +
		"frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
}

// hyperliquidHosts is where a tab reads its account from, mainnet and testnet,
// REST and socket.
const hyperliquidHosts = "https://api.hyperliquid.xyz wss://api.hyperliquid.xyz " +
	"https://api.hyperliquid-testnet.xyz wss://api.hyperliquid-testnet.xyz"

// label is the version as the browser should show it.
func (s *Server) label() string { return s.version }

// SetVersion names the build this daemon is running.
//
// Called once from main before anything is served. The browser is told on the
// hello frame and /api/health answers with it too, which is what makes "is the
// box actually running what I just shipped" a question with an answer.
func (s *Server) SetVersion(v string) { s.version = strings.TrimSpace(v) }

// instruments is one venue's symbol list, cached.
//
// A failed fetch is answered with a stale list rather than an error: an
// hours-old symbol list is almost entirely right, and no list at all is an
// empty picker. See ttlcache.Cache.Get, which is where that rule now lives.
func (s *Server) instruments(ctx context.Context, v domain.Venue) ([]domain.Instrument, error) {
	return s.inst.Get(v, func() ([]domain.Instrument, error) {
		market, err := s.reg.Market(v)
		if err != nil {
			return nil, err
		}
		return market.Instruments(ctx)
	})
}
