// Propr, on a daemon that serves it.
//
// Propr refuses several accounts trading from one IP. When this terminal was
// hosted, every user's orders left from the server's one address, so Propr
// was kept to its owner. On the owner's own machine the address is theirs
// alone, and Propr is served whenever the daemon has an account.
//
// Everything here goes when Propr does. See internal/exchange/propr.

package server

import (
	"context"
	"net/http"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/propr"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// EnablePropr serves Propr. Called once at startup, before Handler, and only
// on a daemon with an account. The venue list main builds must already know
// Propr, so main turns it on in domain first; this says so again, which is
// harmless, for a server built without main.
func (s *Server) EnablePropr() {
	domain.EnablePropr()
	s.propr = true
}

// venueAllowed is whether the account may see and use a venue: every live
// venue, Propr only where this daemon serves it.
func (s *Server) venueAllowed(_ store.User, v domain.Venue) bool {
	return v != domain.Propr || s.propr
}

// notFound answers as a path nothing is registered at, for a venue this
// daemon does not serve.
func (s *Server) notFound(c *gin.Context) {
	writeErr(c.Writer, http.StatusNotFound, "404 page not found")
}

// allowedVenues is the live venues, less any this user may not see.
func (s *Server) allowedVenues(u store.User) []domain.Venue {
	var out []domain.Venue
	for _, v := range domain.LiveVenues() {
		if s.venueAllowed(u, v) {
			out = append(out, v)
		}
	}
	return out
}

// proprRoutes adds Propr's own routes, on a daemon that serves it.
func (s *Server) proprRoutes(read, write *gin.RouterGroup) {
	if !s.propr {
		return
	}
	read.GET("/api/propr/challenge", s.handleProprChallenge)
	read.GET("/api/propr/accounts", s.handleProprAccounts)
	write.PUT("/api/propr/account", s.handleProprUseAccount)
}

// challenger is the Propr trader's reading of the challenge.
type challenger interface {
	Challenge(ctx context.Context) (propr.Challenge, error)
}

// handleProprChallenge says where the active challenge stands: the target, the
// drawdown floor and today's loss floor against the equity now.
func (s *Server) handleProprChallenge(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	if !s.venueAllowed(u, domain.Propr) {
		s.notFound(c)
		return
	}
	acct, release, err := s.auth.Hub.Acquire(account.Key{UserID: u.ID, Venue: domain.Propr})
	if err != nil {
		writeErr(w, http.StatusConflict, "Connect your Propr key first.")
		return
	}
	defer release()
	ch, ok := acct.Trader().(challenger)
	if !ok {
		writeErr(w, http.StatusConflict, "Connect your Propr key first.")
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()
	out, err := ch.Challenge(ctx)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, out)
}

// accountLister is the Propr trader's list of its key's challenges.
type accountLister interface {
	Accounts(ctx context.Context) ([]propr.ChallengeAccount, error)
	account.AccountChooser
}

// proprTrader opens the user's Propr account for one request, or answers.
func (s *Server) proprTrader(c *gin.Context) (store.User, *account.Account, accountLister, func(), bool) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return u, nil, nil, nil, false
	}
	if !s.venueAllowed(u, domain.Propr) {
		s.notFound(c)
		return u, nil, nil, nil, false
	}
	acct, release, err := s.auth.Hub.Acquire(account.Key{UserID: u.ID, Venue: domain.Propr})
	if err != nil {
		writeErr(w, http.StatusConflict, "Connect your Propr key first.")
		return u, nil, nil, nil, false
	}
	l, ok := acct.Trader().(accountLister)
	if !ok {
		release()
		writeErr(w, http.StatusConflict, "Connect your Propr key first.")
		return u, nil, nil, nil, false
	}
	return u, acct, l, release, true
}

// handleProprAccounts lists the challenges the key holds, the traded one
// marked, for the account picker in the Exchanges dialog.
func (s *Server) handleProprAccounts(c *gin.Context) {
	_, _, l, release, ok := s.proprTrader(c)
	if !ok {
		return
	}
	defer release()
	ctx, cancel := timeoutCtx(c.Request, 20*time.Second)
	defer cancel()
	list, err := l.Accounts(ctx)
	if err != nil {
		writeErr(c.Writer, http.StatusBadGateway, err.Error())
		return
	}
	c.Writer.Header().Set("Cache-Control", "no-store")
	writeJSON(c.Writer, http.StatusOK, map[string]any{"accounts": list})
}

// handleProprUseAccount trades another of the key's challenges.
//
// Refused while the account traded now has a position or an order open. A
// breakout entry is held by this daemon with no account of its own, so it
// would fire on whichever is traded when its level comes, and the ledger's
// rows for resting orders would be asked about on an account that never had
// them. Close what is open, then switch.
func (s *Server) handleProprUseAccount(c *gin.Context) {
	w, r := c.Writer, c.Request
	var req struct {
		AccountID string `json:"account_id"`
	}
	u, _, l, release, ok := s.proprTrader(c)
	if !ok {
		return
	}
	defer release()
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()

	list, err := l.Accounts(ctx)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	var to, from *propr.ChallengeAccount
	for i := range list {
		if list[i].AccountID == req.AccountID {
			to = &list[i]
		}
		if list[i].Trading {
			from = &list[i]
		}
	}
	if to == nil {
		writeErr(w, http.StatusNotFound, "That challenge is not active on this key.")
		return
	}
	if from != nil && from.AccountID == to.AccountID {
		writeJSON(w, http.StatusOK, map[string]any{"accounts": list})
		return
	}
	if busy, err := s.proprBusy(ctx, l); err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	} else if busy != "" && from != nil {
		writeErr(w, http.StatusConflict, "Close the "+busy+" on "+from.Label+" first, then switch.")
		return
	}

	if err := s.auth.Store.SetCredentialAccount(ctx, u.ID, domain.Propr, to.AccountID, "Trading "+to.Label); err != nil {
		s.log.Error("choosing a propr account", "user", u.ID, "err", err)
		writeErr(w, http.StatusInternalServerError, "That choice could not be saved. Please try again.")
		return
	}
	// Opened again on the next ask, on the new account: its streams, its
	// positions and its orders all start from the challenge chosen.
	l.UseAccount(to.AccountID)
	s.auth.Hub.Drop(account.Key{UserID: u.ID, Venue: domain.Propr})
	s.log.Info("propr account chosen", "user", u.ID, "account", to.AccountID, "label", to.Label)

	for i := range list {
		list[i].Trading = list[i].AccountID == to.AccountID
	}
	writeJSON(w, http.StatusOK, map[string]any{"accounts": list})
}

// proprBusy names what is open on the account traded now, "" for nothing.
func (s *Server) proprBusy(ctx context.Context, t any) (string, error) {
	type reader interface {
		Positions(ctx context.Context) ([]domain.Position, error)
		AccountOpenOrders(ctx context.Context) ([]domain.Order, error)
	}
	rd, ok := t.(reader)
	if !ok {
		return "", nil
	}
	pos, err := rd.Positions(ctx)
	if err != nil {
		return "", err
	}
	ords, err := rd.AccountOpenOrders(ctx)
	if err != nil {
		return "", err
	}
	switch {
	case len(pos) > 0 && len(ords) > 0:
		return "positions and orders", nil
	case len(pos) > 0:
		return "positions", nil
	case len(ords) > 0:
		return "orders", nil
	}
	return "", nil
}
