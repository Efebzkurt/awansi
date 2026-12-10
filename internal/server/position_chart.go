package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/gin-gonic/gin"
)

// positionCharter is the part of an account the chart under a closed
// position needs. See account.PositionChart.
type positionCharter interface {
	PositionChart(ctx context.Context, sym domain.Symbol, id string, read account.KlineReader) (account.PositionChart, error)
}

// handlePositionChart answers the chart opened under a row of the position
// history: the candles around one closed position and its fills.
//
// The venue is named, never "all": a row knows which exchange it is from. The
// first look at a position reads its candles from the venue through the same
// cache the charts use; every look after that is answered from the kept copy.
func (s *Server) handlePositionChart(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	sym, err := historySymbol(q.Get("symbol"))
	if err != nil || sym == "" {
		writeErr(w, http.StatusBadRequest, "A market symbol is required.")
		return
	}
	id := strings.TrimSpace(q.Get("id"))
	if id == "" || len(id) > 80 {
		writeErr(w, http.StatusBadRequest, "A position id is required.")
		return
	}
	venue := domain.Venue(strings.ToLower(q.Get("venue")))
	if !venue.Live() {
		writeErr(w, http.StatusBadRequest, "That exchange has no position history.")
		return
	}
	market, err := s.reg.Market(venue)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()
	h, ok := acct.(positionCharter)
	if !ok {
		writeErr(w, http.StatusBadRequest, "That exchange has no position history.")
		return
	}

	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()
	read := func(ctx context.Context, sym domain.Symbol, iv domain.Interval, start int64, limit int) ([]candles.Bar, error) {
		return exchange.Klines(ctx, market, sym, iv, limit, start, 0)
	}
	chart, err := h.PositionChart(ctx, sym, id, read)
	switch {
	case errors.Is(err, account.ErrNoPosition):
		writeErr(w, http.StatusNotFound, "That position is not in your history.")
		return
	case errors.Is(err, account.ErrNoHistory):
		writeErr(w, http.StatusBadRequest, "That exchange has no position history.")
		return
	case err != nil:
		s.log.Error("position chart", "user", u.ID, "venue", venue, "position", id, "err", err)
		writeErr(w, http.StatusBadGateway, "The chart could not be loaded. Please try again.")
		return
	}
	writeJSON(w, http.StatusOK, chart)
}
