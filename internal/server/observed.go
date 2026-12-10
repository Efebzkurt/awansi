package server

import (
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/trading"
	"github.com/gin-gonic/gin"
)

// handleObserved is a tab saying it saw some of this account's orders end or
// fill on its own socket to the venue. The daemon asks the venue about each,
// see trading.Observed; what the tab said is only which orders to look at.
//
// Answered once the questions are asked, which is a few hundred milliseconds,
// and the tab does not wait on it: it already drew what it saw.
func (s *Server) handleObserved(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	venue := domain.Venue(strings.ToLower(c.Param("venue")))
	if !venue.Live() {
		writeErr(w, http.StatusBadRequest, "unknown venue")
		return
	}
	var body struct {
		Orders []trading.Seen `json:"orders"`
	}
	if !decodeJSON(w, r, &body, 16<<10, "That list of orders could not be read.") {
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()
	asked, err := s.trading.Observed(ctx, u.ID, venue, body.Orders)
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]any{"asked": asked})
}
