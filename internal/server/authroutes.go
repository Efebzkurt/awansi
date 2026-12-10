package server

import (
	"net/http"

	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/gin-gonic/gin"
)

// handleMe is what the browser asks on first paint.
//
// On a daemon with an account it is always the local user: there is no
// sign-in. On one started with --auth=none it is nobody, answered with 200
// and authed:false rather than 401, and the terminal draws public market data.
func (s *Server) handleMe(c *gin.Context) {
	w, r := c.Writer, c.Request
	out := map[string]any{
		"authed": false,
		// Nobody signed in means the default exchange's public data, which is
		// what the frontend falls back to when this is empty.
		"venue": "",
		// Whether this daemon has an account at all. False under --auth=none,
		// which serves market data only.
		"accounts": s.auth != nil,
		"default":  venues.Default,
	}

	u, ok := UserFrom(r.Context())
	if !ok {
		// No caching: the answer is per-caller and changes the moment a token
		// is refreshed.
		w.Header().Set("Cache-Control", "no-store")
		writeJSON(w, http.StatusOK, out)
		return
	}

	w.Header().Set("Cache-Control", "no-store")
	out["authed"] = true
	out["venue"] = liveSelection(u.SelectedVenue)
	// The id, which the account mark is drawn from until an exchange is
	// connected and its address takes over.
	out["user"] = map[string]any{"id": u.ID}
	writeJSON(w, http.StatusOK, out)
}
