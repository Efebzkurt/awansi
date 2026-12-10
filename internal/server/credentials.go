package server

import (
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/gin-gonic/gin"
)

// handleConnectExchange stores a key, after proving it works and refusing the
// ones that should not be held. See credentials.Service.Connect.
func (s *Server) handleConnectExchange(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}

	// No caching, ever. The response says which permissions a key has, and an
	// intermediary holding that is a needless hint about somebody's account.
	w.Header().Set("Cache-Control", "no-store")

	var req connectRequest
	if !decodeJSON(w, r, &req, 8<<10, "could not read that request") {
		return
	}

	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(req.Venue)))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if !s.venueAllowed(u, venue) {
		s.notFound(c)
		return
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	cred, err := s.creds.Connect(ctx, u, venue, secrets.Secret{
		APIKey: req.APIKey, APISecret: req.APISecret,
	})
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"connection": toConnection(cred)})
}

// handleVerifyExchange re-runs preflight against a key already stored. See
// credentials.Service.Verify.
func (s *Server) handleVerifyExchange(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(c.Param("venue")))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	cred, saved, err := s.creds.Verify(ctx, u.ID, venue)
	if err != nil {
		// A key that was checked and failed is still shown as it now stands,
		// so the dialog can say what changed.
		var ref refusal.Error
		if saved && errors.As(err, &ref) {
			extra := map[string]any{"connection": toConnection(cred)}
			for k, v := range ref.Extra {
				extra[k] = v
			}
			ref.Extra = extra
			err = ref
		}
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"connection": toConnection(cred)})
}

// handleDisconnectExchange forgets a key.
func (s *Server) handleDisconnectExchange(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(c.Param("venue")))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := timeoutCtx(r, 15*time.Second)
	defer cancel()

	if err := s.creds.Disconnect(ctx, u.ID, venue, u.SelectedVenue); err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"disconnected": venue})
}

// handleSelectVenue points the terminal at one exchange.
func (s *Server) handleSelectVenue(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	var req selectVenueRequest
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}

	ctx, cancel := timeoutCtx(r, 10*time.Second)
	defer cancel()

	name, err := s.creds.Select(ctx, u.ID, strings.ToLower(strings.TrimSpace(req.Venue)))
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"venue": name})
}
