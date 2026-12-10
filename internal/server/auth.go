package server

import (
	"context"
	"errors"
	"net/http"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// touchEvery rate-limits the activity write, so a page view is not a database
// write.
const touchEvery = 5 * time.Minute

// Auth is everything the server needs to act for the terminal's owner. Nil
// when the daemon runs with --auth=none, which serves public market data only.
//
// There is no sign-in. The terminal runs on its owner's machine, bound to
// loopback, and every request is the one local user's. What stands between a
// web page somebody happens to have open and this daemon's order routes is
// the origin and host checks in middleware.go, which is why they are strict.
type Auth struct {
	Store   *store.Store
	Keyring *secrets.Keyring
	Hub     *account.Hub

	// Origins is the exact set of origins allowed to call the write routes
	// and open the websocket: the terminal's own pages and nothing else. A
	// page allowed to connect can trade with the owner's money.
	Origins []string

	// Sandbox routes signed requests to each venue's testnet. Set once at
	// startup rather than per request so no message from a browser can move
	// it.
	Sandbox bool

	// mu guards localID, the user every request acts as: found or made on
	// the first request that succeeds, and asked again after one that did
	// not, so a database that was slow to start is not remembered as broken.
	mu      sync.Mutex
	localID uuid.UUID
}

func NewAuth(st *store.Store, kr *secrets.Keyring, hub *account.Hub,
	origins []string, sandbox bool) (*Auth, error) {

	if st == nil || kr == nil {
		return nil, errors.New("server: accounts need a store and a keyring")
	}
	if len(origins) == 0 {
		return nil, errors.New("server: accounts need the origins the terminal is served from")
	}
	return &Auth{Store: st, Keyring: kr, Hub: hub, Origins: origins, Sandbox: sandbox}, nil
}

// local is the terminal's one user, read fresh each time so a changed row
// or a newly chosen venue is what the next request sees.
func (a *Auth) local(ctx context.Context) (store.User, error) {
	a.mu.Lock()
	id := a.localID
	a.mu.Unlock()
	if id == uuid.Nil {
		u, err := a.Store.LocalUser(ctx)
		if err != nil {
			return store.User{}, err
		}
		a.mu.Lock()
		a.localID = u.ID
		a.mu.Unlock()
		id = u.ID
	}
	u, err := a.Store.User(ctx, id)
	if err != nil {
		return store.User{}, err
	}
	// Activity is a nicety; a failed write of it is not a failed request.
	_ = a.Store.TouchUser(ctx, u.ID, touchEvery)
	return u, nil
}

type ctxKey int

const userKey ctxKey = iota

// UserFrom returns the user a request acts for, if there is one.
func UserFrom(ctx context.Context) (store.User, bool) {
	u, ok := ctx.Value(userKey).(store.User)
	return u, ok
}

// requireUserFrom is UserFrom with the refusal that always followed it.
//
// The handlers that call it are behind requireUser already, so the branch is
// unreachable in a running daemon and is there on purpose: a handler that
// says who it needs cannot be quietly moved to a route that does not require
// one.
func requireUserFrom(w http.ResponseWriter, r *http.Request) (store.User, bool) {
	u, ok := UserFrom(r.Context())
	if !ok {
		writeErr(w, http.StatusUnauthorized, "The terminal's account is not available.")
	}
	return u, ok
}

// withUser attaches the local user to every request, on a daemon with
// accounts. The checks that decide whether a request may act at all run
// before it, see withLocalHost and requireSameOrigin.
func (s *Server) withUser(c *gin.Context) {
	if s.auth == nil || s.auth.Store == nil {
		return
	}
	ctx, cancel := context.WithTimeout(c.Request.Context(), 10*time.Second)
	defer cancel()
	u, err := s.auth.local(ctx)
	if err != nil {
		s.log.Error("reading the local user", "err", err)
		return
	}
	// The account rides on the request rather than in gin's own key-value bag,
	// so UserFrom stays a function of a context and everything below this,
	// handlers, the order path, the tests, reads it the one way.
	c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), userKey, u))
}

// requireUser refuses anything that needs an account.
func (s *Server) requireUser(c *gin.Context) {
	if _, ok := UserFrom(c.Request.Context()); !ok {
		writeErr(c.Writer, http.StatusUnauthorized, "The terminal's account is not available.")
		c.Abort()
	}
}
