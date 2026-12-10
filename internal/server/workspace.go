package server

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"time"

	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// How the terminal is arranged, kept against the account.
//
// Colours, the indicators under each chart, the watchlist, how the window is
// split: preferences the browser used to keep to itself in localStorage, which
// made them a property of one machine. Somebody who signs in on a laptop
// should find the screen they left on their desktop.
//
// The document is opaque to this service. The browser writes it and the browser
// reads it; nothing here parses a field, and nothing here breaks when the client
// adds one. What is enforced is that it is JSON and that it is small.
//
// Reading and writing are open to any signed-in account. The gate is on the
// route rather than in here, see the registration in routes.go.

// handleWorkspace answers with the stored arrangement, or null for an account
// that has never saved one. Null rather than an error: a first sign-in has no
// workspace and that is the ordinary case, not a failure.
func (s *Server) handleWorkspace(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	ctx, cancel := timeoutCtx(r, 10*time.Second)
	defer cancel()

	doc, err := s.auth.Store.Workspace(ctx, u.ID)
	if err != nil && !errors.Is(err, store.ErrNoUser) {
		s.log.Error("reading a workspace", "err", err)
		writeErr(w, http.StatusInternalServerError, "Your layout could not be loaded. Please try again.")
		return
	}
	if len(doc) == 0 {
		doc = json.RawMessage("null")
	}
	writeJSON(w, http.StatusOK, map[string]any{"workspace": doc})
}

// handleSaveWorkspace records it, as given.
//
// The body is stored rather than re-encoded: round-tripping through a map here
// would reorder keys and drop nothing useful, and the one thing this route must
// not do is quietly change what the browser asked to keep.
func (s *Server) handleSaveWorkspace(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, store.MaxWorkspace))
	if err != nil {
		writeErr(w, http.StatusRequestEntityTooLarge,
			"that arrangement is too large to store")
		return
	}
	if !json.Valid(body) {
		writeErr(w, http.StatusBadRequest, "That request could not be read. Please try again.")
		return
	}

	ctx, cancel := timeoutCtx(r, 10*time.Second)
	defer cancel()

	if err := s.auth.Store.SaveWorkspace(ctx, u.ID, json.RawMessage(body)); err != nil {
		s.log.Error("saving a workspace", "err", err)
		writeErr(w, http.StatusInternalServerError, "Your layout could not be saved. Please try again.")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"saved": true})
}
