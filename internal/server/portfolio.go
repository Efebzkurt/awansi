package server

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// handlePortfolio is what the profile page draws its profit chart and its
// day's change from: the account's value and profit over a day, a week, a
// month and all time, as Hyperliquid works them out.
//
// The account read is the one the connected Hyperliquid key trades. An
// account with no key yet has no history, which is an empty answer rather
// than a refusal: the page draws a flat line at zero.
//
// With ?venue=propr it is the Propr account's instead, worked out from
// Propr's own trades and balance (see propr.Portfolio), for the accounts
// allowed Propr.
func (s *Server) handlePortfolio(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if domain.Venue(strings.ToLower(r.URL.Query().Get("venue"))) == domain.Propr {
		s.proprPortfolio(c, u)
		return
	}
	ctx, cancel := timeoutCtx(r, 15*time.Second)
	defer cancel()
	acct, release, err := s.auth.Hub.Acquire(account.Key{UserID: u.ID, Venue: domain.Hyperliquid})
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	src, err := acct.Trader().AccountSource(ctx)
	release()
	if err != nil || src.Address == "" {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	out, err := hyperliquid.Shared().Portfolio(ctx, src.Address)
	if err != nil {
		s.log.Warn("reading a portfolio", "user", u.ID, "err", err)
		s.answer(w, refusal.New(refusal.Upstream, "Your profit history could not be loaded from Hyperliquid. Please try again in a moment."))
		return
	}
	writeJSON(w, http.StatusOK, out)
}

// portfolioReader is a trader that keeps its own value and profit history.
type portfolioReader interface {
	Portfolio(ctx context.Context) (map[string]hyperliquid.PortfolioWindow, error)
}

// proprPortfolio answers the profile's history for the Propr account.
func (s *Server) proprPortfolio(c *gin.Context, u store.User) {
	w, r := c.Writer, c.Request
	if !s.venueAllowed(u, domain.Propr) {
		s.notFound(c)
		return
	}
	acct, release, err := s.auth.Hub.Acquire(account.Key{UserID: u.ID, Venue: domain.Propr})
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	defer release()
	pr, ok := acct.Trader().(portfolioReader)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{})
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()
	out, err := pr.Portfolio(ctx)
	if err != nil {
		s.log.Warn("reading a propr portfolio", "user", u.ID, "err", err)
		s.answer(w, refusal.New(refusal.Upstream, "Your profit history could not be loaded from Propr. Please try again in a moment."))
		return
	}
	writeJSON(w, http.StatusOK, out)
}
