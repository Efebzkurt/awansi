// Settled funding rates, for the chart's funding pane.

package server

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/gin-gonic/gin"
)

// fundingTTL is how long a settled history is served before the venue is
// asked again. Settlements are hours apart, so a minute can only ever make a
// new one arrive a minute late; it can never show a rate that was not charged.
const fundingTTL = time.Minute

const dayMS = int64(24 * time.Hour / time.Millisecond)

// handleFundingHistory answers every settlement from `start` to now.
//
// The start is floored to its UTC day, both for the cache, whose keys would
// otherwise be every chart's first bar, and because a few settlements more
// than were asked for cost nothing. A venue without a history answers an
// empty list and says so, rather than failing a pane that is only a pane.
func (s *Server) handleFundingHistory(c *gin.Context) {
	w, r := c.Writer, c.Request
	q := r.URL.Query()

	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	sym := domain.Symbol(strings.ToUpper(q.Get("symbol")))
	if sym == "" {
		writeErr(w, http.StatusBadRequest, "A market symbol is required.")
		return
	}
	start, err := strconv.ParseInt(q.Get("start"), 10, 64)
	if err != nil || start <= 0 {
		writeErr(w, http.StatusBadRequest, "The start time must be in milliseconds since the epoch.")
		return
	}
	start -= start % dayMS

	market, err := s.reg.Market(v)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	src, ok := market.(exchange.FundingHistorySource)
	if !ok {
		writeJSON(w, http.StatusOK, map[string]any{
			"symbol": sym, "venue": v, "supported": false, "events": []domain.FundingEvent{},
		})
		return
	}

	ctx, cancel := timeoutCtx(r, 25*time.Second)
	defer cancel()
	key := fmt.Sprintf("%s|%s|%d", v, sym, start)
	events, err := s.funding.Get(key, func() ([]domain.FundingEvent, error) {
		return src.FundingHistory(ctx, sym, start, time.Now().UnixMilli())
	})
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	if events == nil {
		events = []domain.FundingEvent{}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"symbol": sym, "venue": v, "supported": true, "events": events,
	})
}
