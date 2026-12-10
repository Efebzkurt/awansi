package server

import (
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/trading"
	"github.com/gin-gonic/gin"
)

// protectRequest is where the target and the stop should sit.
//
// Zero removes a level. That is not an omission to ignore: dragging a stop off
// the chart has to withdraw it from the exchange too, or the line disappears
// from the screen while the order stays on the book.
type protectRequest struct {
	TakeProfit float64 `json:"tp"`
	StopLoss   float64 `json:"sl"`
}

// handleProtect moves the take-profit and stop-loss on an open position. See
// trading.Service.ProtectPosition for what is decided and why.
func (s *Server) handleProtect(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	if s.overOrderRate(w, u.ID.String(), "too many changes in the last minute; let the exchange catch up") {
		return
	}

	venue, err := domain.ParseVenue(strings.ToLower(c.Param("venue")))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	var req protectRequest
	if !decodeJSON(w, r, &req, 4<<10, "could not read that request") {
		return
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	legs, pos, err := s.trading.ProtectPosition(ctx, trading.ProtectTicket{
		UserID: u.ID, Venue: venue, Symbol: domain.Symbol(strings.ToUpper(c.Param("symbol"))),
		TakeProfit: req.TakeProfit, StopLoss: req.StopLoss,
	})
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"protection": wireOrders(legs), "position": pos})
}

// handleProtectRestingOrder moves the target and the stop on an entry that has
// not filled yet. See trading.Service.ProtectResting.
func (s *Server) handleProtectRestingOrder(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	if s.overOrderRate(w, u.ID.String(), "too many changes in the last minute; let the exchange catch up") {
		return
	}

	var req protectRequest
	if !decodeJSON(w, r, &req, 4<<10, "could not read that request") {
		return
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	ref, err := s.resolveOrder(ctx, u.ID, c)
	if err != nil {
		s.answer(w, err)
		return
	}
	row, legs, err := s.trading.ProtectResting(ctx, u.ID, ref, req.TakeProfit, req.StopLoss)
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"order": rowToWire(row), "protection": wireOrders(legs),
	})
}

// wireOrders is toWireOrder over a list, never nil, so an empty answer is [].
func wireOrders(os []domain.Order) []wireOrder {
	out := make([]wireOrder, 0, len(os))
	for _, o := range os {
		out = append(out, toWireOrder(o))
	}
	return out
}
