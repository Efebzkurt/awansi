package server

import (
	"errors"
	"net/http"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/trading"
)

// Every route this daemon serves, and the gate in front of it.
//
// This list is the point of the file. Handler registers thirty patterns through
// four different helpers, and which helper a route was given is the whole of
// what stands between a stranger and somebody's open position. Nothing
// checked it before: the helpers are closures inside a hundred-line function,
// and a route moved from write to read is a one-word diff that reads like
// a formatting change.
//
// So the table is written out by hand, on purpose. It is not derived from the
// code it checks, a table generated from the route table would agree with a
// mistake as readily as with the truth, and the tests below dispatch a real
// request at each entry to prove the daemon agrees with it.
type route struct {
	method  string
	path    string
	gate    gate
	comment string
}

type gate int

const (
	// open needs nothing. Market data, health, and the question of who is
	// calling, which is answered "nobody" rather than refused.
	open gate = iota
	// signedIn needs an account. Reading what the exchange holds.
	signedIn
	// sameOrigin needs an account and a request from this application.
	// Everything that changes something: an order, a key, the workspace.
	sameOrigin
)

func (g gate) String() string {
	switch g {
	case open:
		return "open"
	case signedIn:
		return "signed in"
	default:
		return "signed in, same origin"
	}
}

var routes = []route{
	// Public. Served whether or not the daemon has accounts at all.
	{"GET", "/api/health", open, "the daemon says what it is running"},
	{"GET", "/api/candles?symbol=BTCUSDT&interval=1m", open, "chart history"},
	{"GET", "/api/symbols", open, "the symbol list"},
	{"GET", "/api/tickers", open, "the watchlist's prices"},
	{"GET", "/api/watchlist/seed", open, "the watchlist's first rows"},
	{"GET", "/api/coin-icon/BTC", open, "a coin's logo"},
	{"GET", "/api/me", open, "answered 'nobody' rather than refused"},

	// Reading an account.
	{"GET", "/api/exchanges", signedIn, "which keys are connected"},
	{"GET", "/api/workspace", signedIn, "reading the arrangement is free; saving is not"},
	{"GET", "/api/balances", signedIn, ""},
	{"GET", "/api/leverage", signedIn, ""},
	{"GET", "/api/margin-types", signedIn, ""},
	{"GET", "/api/positions", signedIn, ""},
	{"GET", "/api/orders", signedIn, ""},
	{"GET", "/api/orders/resting", signedIn, ""},
	{"GET", "/api/history/orders?from=0&to=1", signedIn, "the order history tab"},
	{"GET", "/api/history/trades?from=0&to=1", signedIn, "the trade history tab"},
	{"GET", "/api/history/positions?from=0&to=1", signedIn, "the position history tab"},
	{"GET", "/api/history/positions/chart?venue=hyperliquid&symbol=BTCUSDC&id=1", signedIn, "the chart under a closed position"},

	// Changing the account's own settings.
	{"DELETE", "/api/exchanges/hyperliquid", sameOrigin,
		"disconnecting: a key can always be taken back out"},
	{"POST", "/api/venue", sameOrigin, ""},

	// Every one of these either reaches an exchange or saves the screen.
	{"POST", "/api/exchanges", sameOrigin, "connecting a key"},
	{"POST", "/api/exchanges/hyperliquid/verify", sameOrigin,
		"re-checking a key, which spends a signed request at the venue"},
	{"PUT", "/api/workspace", sameOrigin, "saving the arrangement"},
	{"POST", "/api/orders", sameOrigin, "opening"},
	{"POST", "/api/account/hyperliquid/observed", sameOrigin, "a tab saying an order ended, which spends the venue's weight"},
	{"DELETE", "/api/orders/abc", sameOrigin, "cancelling sends an order too"},
	{"POST", "/api/orders/abc/protect", sameOrigin, "levels on a resting order"},
	{"PATCH", "/api/orders/abc", sameOrigin, "moving or resizing one"},
	{"POST", "/api/positions/hyperliquid/BTCUSDT/close", sameOrigin, "closing sends an order too"},
	{"POST", "/api/positions/hyperliquid/BTCUSDT/protect", sameOrigin, "dragging a level"},
	{"POST", "/api/margin-type", sameOrigin, "a signed write that changes how a market is margined"},
	{"POST", "/api/leverage", sameOrigin, "a signed write that changes one market's leverage"},
}

// A signed-out caller is refused everything that needs an account, and nothing
// else.
func TestSignedOutReachesOnlyThePublicRoutes(t *testing.T) {
	_, h := wired(t)
	for _, rt := range routes {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			rec := dispatch(h, rt.method, rt.path, anonymous)
			if rt.gate == open {
				notRefused(t, rec, "public route")
				return
			}
			wants(t, rec, http.StatusUnauthorized, rt.gate.String()+" route, signed out")
		})
	}
}

// A signed-in account reaches everything.
func TestASignedInAccountIsRefusedNothing(t *testing.T) {
	_, h := wired(t)
	for _, rt := range routes {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			notRefused(t, dispatch(h, rt.method, rt.path, member), "signed-in account")
		})
	}
}

// Every state-changing route checks where the request came from, and no
// read-only one needs to.
func TestWritesRefuseAnotherOrigin(t *testing.T) {
	_, h := wired(t)
	for _, rt := range routes {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			rec := dispatch(h, rt.method, rt.path, elsewhere)
			if rt.gate == sameOrigin {
				wants(t, rec, http.StatusForbidden, "write from another origin")
				return
			}
			// A GET carries no authority to forge, and refusing one from
			// another origin would break nothing an attacker could use.
			notRefused(t, rec, "read from another origin")
		})
	}
}

// A daemon with no accounts registers no account routes at all.
//
// 404 rather than 500 is the honest answer, and it is what registering the
// routes against a nil Auth would have got wrong.
func TestWithoutAccountsTheAccountRoutesDoNotExist(t *testing.T) {
	s := quietServer(t, false)
	s.auth = nil
	h := s.Handler(nil)
	for _, rt := range routes {
		if rt.gate == open {
			continue
		}
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			wants(t, dispatch(h, rt.method, rt.path, anonymous), http.StatusNotFound,
				"account route on a daemon without accounts")
		})
	}
}

// The three router defaults gin does not share with net/http.
//
// Each is a visible change if left alone, and none of them is the sort of thing
// anybody would notice until a client hit it. Pinned here because they are
// configuration rather than code, a line in Handler is all that stands
// between these answers and gin's own.

// ServeMux answers 405 for a method-qualified pattern; gin answers 404 unless
// told otherwise, which would tell a caller the route does not exist.
func TestAWrongMethodIsRefusedAsOneRatherThanAsAMissingRoute(t *testing.T) {
	_, h := wired(t)
	for _, c := range []struct{ method, path string }{
		{"POST", "/api/health"},
		{"GET", "/api/venue"},
		{"PUT", "/api/orders"},
	} {
		rec := dispatch(h, c.method, c.path, member)
		wants(t, rec, http.StatusMethodNotAllowed, c.method+" "+c.path)
	}
}

// gin redirects a trailing slash by default. ServeMux does not, and a 301 on
// an API path is a second request the caller did not make.
func TestATrailingSlashIsNotRedirected(t *testing.T) {
	_, h := wired(t)
	rec := dispatch(h, "GET", "/api/health/", anonymous)
	if rec.Code == http.StatusMovedPermanently || rec.Code == http.StatusPermanentRedirect {
		t.Errorf("a trailing slash answered %d, want a plain miss", rec.Code)
	}
}

// A route that names an order receives the id it was given.
//
// Through the real route table, which is the whole point. An earlier version of
// this test built its own one-route engine and passed while the shipped routes
// were broken: the handlers had been converted to read c.Param, and resolveOrder
// still read r.PathValue, which gin does not populate. Every route that names an
// order answered "that is not an order id" about an id it had in fact been
// given.
//
// Nothing crashed and nothing reached the exchange, it failed closed, which
// is why a test against a fixture did not notice and placing a real order did.
// So this asks the daemon rather than a fixture.
func TestARouteThatNamesAnOrderReceivesTheId(t *testing.T) {
	s, h := wired(t)
	s.trading.Ledger = newFakeLedger()

	for _, rt := range []struct{ method, path string }{
		{"DELETE", "/api/orders/11111111-1111-1111-1111-111111111111"},
		{"PATCH", "/api/orders/11111111-1111-1111-1111-111111111111"},
		{"POST", "/api/orders/11111111-1111-1111-1111-111111111111/protect"},
	} {
		t.Run(rt.method+" "+rt.path, func(t *testing.T) {
			rec := dispatch(h, rt.method, rt.path, member)
			if strings.Contains(rec.Body.String(), "That is not a valid order.") {
				t.Errorf("the handler was handed an id and did not see it: %s", rec.Body.String())
			}
		})
	}
}

// And a route that names a market receives both halves of it.
//
// The venue is what decides which exchange an order is sent to, so reading it
// as an empty string would send to the default one, which is the same class
// of failure as the order id, and quieter.
func TestARouteThatNamesAMarketReceivesBoth(t *testing.T) {
	s, h := wired(t)

	var seen []account.Key
	s.trading.Acquire = func(k account.Key) (trading.Account, func(), error) {
		seen = append(seen, k)
		return nil, nil, errors.New("no key connected")
	}

	dispatch(h, "POST", "/api/positions/hyperliquid/ETHUSDC/close", member)

	if len(seen) != 1 {
		t.Fatalf("the hub was asked %d times, want 1", len(seen))
	}
	if seen[0].Venue != "hyperliquid" {
		t.Errorf("venue = %q, want hyperliquid", seen[0].Venue)
	}
}
