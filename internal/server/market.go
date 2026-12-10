// The public market data routes: what is listed, and what it has done.
//
// Free to anyone, signed in or not, which is what makes them the parts of the
// terminal a visitor with no account can use. None of them touches an account and
// none of them reaches a credential; the only thing behind them is the feed
// registry and the venue adapters underneath it.

package server

import (
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/gin-gonic/gin"
)

func (s *Server) handleHealth(c *gin.Context) {
	w := c.Writer
	feeds := make([]string, 0, 8)
	for _, k := range s.reg.Live() {
		feeds = append(feeds, k.String())
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"venue": venues.Default, "feeds": feeds, "version": s.label(),
	})
}
func (s *Server) handleSymbols(c *gin.Context) {
	w, r := c.Writer, c.Request
	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := timeoutCtx(r, 25*time.Second)
	defer cancel()

	list, err := s.instruments(ctx, v)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"symbols": list, "venue": v})
}

// handleCandles serves the closed history a chart draws before its first live
// frame arrives.
func (s *Server) handleCandles(c *gin.Context) {
	w, r := c.Writer, c.Request
	q := r.URL.Query()

	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	iv, err := domain.ParseInterval(q.Get("tf"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	sym := domain.Symbol(strings.ToUpper(q.Get("symbol")))
	if sym == "" {
		writeErr(w, http.StatusBadRequest, "A market symbol is required.")
		return
	}
	limit, _ := strconv.Atoi(q.Get("limit"))
	if limit <= 0 {
		limit = 1000
	}

	// Where in history to read from, for a chart paging backwards.
	//
	// `end` is the open time of the oldest bar the browser already holds; the
	// venue is asked for what came before it. Each adapter maps the pair onto
	// its own vocabulary, startTime/endTime, start/end, before/after, and
	// clamps the limit to what that venue will serve in one request, so the
	// browser does not have to know what that is.
	//
	// Negative values are refused rather than passed on: a venue reading a
	// nonsense timestamp answers with its newest bars, which would arrive here
	// looking exactly like a page of history and splice a second copy of the
	// present into the past.
	startMS, _ := strconv.ParseInt(q.Get("start"), 10, 64)
	endMS, _ := strconv.ParseInt(q.Get("end"), 10, 64)
	if startMS < 0 || endMS < 0 {
		writeErr(w, http.StatusBadRequest, "The start and end times must be in milliseconds since the epoch.")
		return
	}

	market, err := s.reg.Market(v)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := timeoutCtx(r, 25*time.Second)
	defer cancel()

	// A range chart has no history here, and says so rather than erroring.
	//
	// No venue publishes range candles, so there is nothing for REST to
	// answer with: the only range bars that exist are the ones this process
	// folded, and those arrive on the socket with the snapshot. Answering 200
	// with an empty list and a zero step keeps the browser on one code path,
	// it asks the same way for both kinds and draws whatever comes back.
	if iv.Kind() == domain.Ranged {
		writeJSON(w, http.StatusOK, map[string]any{
			"symbol": sym, "venue": v,
			"interval": iv, "step_ms": 0, "bars": []candles.Bar{},
		})
		return
	}

	// Straight to REST rather than through the registry: a chart being drawn
	// for the first time should not start a websocket as a side effect of
	// asking for history.
	//
	// Through the cache, because this is the request every user makes and they
	// all make it for the same few charts. See exchange.Klines.
	bars, err := exchange.Klines(ctx, market, sym, iv, limit, startMS, endMS)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"symbol": sym, "venue": v,
		"interval": iv, "step_ms": iv.StepMS(), "bars": bars,
	})
}
