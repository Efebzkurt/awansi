package server

import (
	"context"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trade"
	"github.com/efebzkurt/awansi/internal/trading"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// placeRequest is what the ticket sends.
//
// Every number on it is re-derived server-side before anything is sent: what
// the browser puts here is what it drew the ticket with, not what gets traded.
type placeRequest struct {
	Venue         string  `json:"venue"`
	Symbol        string  `json:"symbol"`
	Side          string  `json:"side"`
	Type          string  `json:"type"`
	Price         float64 `json:"price,omitempty"`
	TriggerPrice  float64 `json:"trigger_price,omitempty"`
	Qty           float64 `json:"qty,omitempty"`
	Notional      float64 `json:"notional,omitempty"`
	RiskPct       float64 `json:"risk_pct,omitempty"`
	Leverage      int     `json:"leverage,omitempty"`
	TakeProfit    float64 `json:"tp,omitempty"`
	StopLoss      float64 `json:"sl,omitempty"`
	ReduceOnly    bool    `json:"reduce_only,omitempty"`
	ClientOrderID string  `json:"coid"`
}

// handlePlaceOrder is the only path that spends money.
func (s *Server) handlePlaceOrder(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}

	// Counted before anything else this handler does, so a loop is stopped at
	// the door rather than after it has opened a credential and called a venue.
	if s.overOrderRate(w, u.ID.String(), "too many orders in the last minute; check the terminal before sending more") {
		return
	}

	var req placeRequest
	if !decodeJSON(w, r, &req, 8<<10, "could not read that order") {
		return
	}

	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(req.Venue)))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	side, err := trade.ParseSide(req.Side)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	out, err := s.trading.Place(ctx, trading.PlaceTicket{
		UserID: u.ID, Venue: venue, Side: side,
		Symbol: domain.Symbol(strings.ToUpper(strings.TrimSpace(req.Symbol))),
		Type:   req.Type, Price: req.Price, TriggerPrice: req.TriggerPrice,
		Qty: req.Qty, Notional: req.Notional, RiskPct: req.RiskPct, Leverage: req.Leverage,
		TakeProfit: req.TakeProfit, StopLoss: req.StopLoss,
		ReduceOnly: req.ReduceOnly, ClientOrderID: req.ClientOrderID,
	})
	if err != nil {
		s.answer(w, err)
		return
	}

	if out.Duplicate {
		writeJSON(w, http.StatusOK, map[string]any{
			"order": rowToWire(out.Row), "duplicate": true,
		})
		return
	}

	// The venue's answer, with the two things only this side knows: our row id
	// and the bracket it is carrying. Without them a tab has to wait for a
	// reload before it can draw or move the levels on an order it just placed.
	wireEntry := toWireOrder(out.Entry)
	wireEntry.ID = out.Row.ID.String()
	wireEntry.TakeProfit, wireEntry.StopLoss = out.TakeProfit, out.StopLoss

	wireFollow := make([]wireOrder, 0, len(out.Legs))
	for _, leg := range out.Legs {
		wireFollow = append(wireFollow, toWireOrder(leg))
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"order":      wireEntry,
		"protection": wireFollow,
	})
}

// markPrice is the last trade this order is sized against, or the reason there
// is not one worth sizing against.
//
// Two things it refuses, each of which used to be a silent wrong answer:
//
//   - A price nobody is receiving. The board only carries symbols some tab is
//     watching, and the browser puts every charted symbol and every open
//     position on that list, so a gap here means the feed is genuinely not
//     up, not that the user picked an unusual market.
//   - A price that has stopped moving. The last print is a claim about now; one
//     from four minutes ago is a claim about four minutes ago wearing the same
//     clothes.
//
// Sizing against a price the browser sent was never an option: a stale tab
// would size an order against a market the price left minutes ago, and the
// whole point of deciding it here is that this side knows what it is receiving.
func (s *Server) markPrice(v domain.Venue, sym domain.Symbol) (float64, error) {
	board := s.board(v)
	if board == nil {
		return 0, fmt.Errorf("Market data for %s is not available right now.", v)
	}
	now := func() (float64, error) {
		print, ok := board.LastPrint(sym)
		return trading.FreshMark(print, ok, s.latestMark(v, sym), v, sym, time.Now())
	}
	// Nothing current: ask the venue for this market's mark and wait a
	// moment for it, rather than refusing. See awaitMark.
	var watch func() func()
	if mb := s.markBoard(v); mb != nil {
		watch = func() func() { return mb.Watch(context.Background(), []domain.Symbol{sym}) }
	}
	return awaitMark(now, watch, markWait, markPoll, markHold)
}

// latestMark is the newest mark this daemon holds for a market: the chart
// feed's, where a tab is charting it, or the mark board's, where a tab holds a
// position in it off the charts. Zero when neither has one.
func (s *Server) latestMark(v domain.Venue, sym domain.Symbol) domain.Funding {
	var best domain.Funding
	if s.reg != nil {
		if f, ok := s.reg.Running(feed.Key{Venue: v, Symbol: sym}); ok && f != nil {
			best = f.Mark()
		}
	}
	if b := s.markBoard(v); b != nil {
		for _, m := range b.Marks([]domain.Symbol{sym}) {
			if m.AtMS > best.AtMS {
				best = m
			}
		}
	}
	return best
}

// handleRestingOrders answers with what the venue itself says is resting.
//
// Not the ledger, and not the in-memory map either: this asks the exchange and
// returns the answer unchanged. It exists because those three can disagree, and
// when they do there is no other way to find out which one is wrong, the
// terminal draws the map, the map is fed by a listing, and a listing that comes
// back short is invisible from every screen in the product.
//
// It earned its place on 2026-09-03: a limit sell resting at the exchange,
// visible on the exchange's own page, absent from this listing, and therefore
// closed in the ledger by the reconciler. Answering "what does the venue actually hold" took a
// deployment; it should take a request.
//
// Read-only in the strongest sense, it places nothing, cancels nothing and
// writes nothing down.
func (s *Server) handleRestingOrders(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}

	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	acct, release, ok := s.openAccount(w, u, v)
	if !ok {
		return
	}
	defer release()

	// A symbol narrows the question, which is the difference this endpoint was
	// added to measure: some venues answer an unnarrowed listing with less than
	// everything.
	open, err := acct.Trader().OpenOrdersFor(ctx,
		domain.Symbol(strings.ToUpper(r.URL.Query().Get("symbol"))))
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}

	out := make([]wireOrder, 0, len(open))
	for _, o := range open {
		out = append(out, toWireOrder(o))
	}
	writeJSON(w, http.StatusOK, map[string]any{"venue": v, "resting": out})
}

// handleCancelOrder withdraws a resting order.
func (s *Server) handleCancelOrder(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}

	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	ref, err := s.resolveOrder(ctx, u.ID, c)
	if err != nil {
		s.answer(w, err)
		return
	}
	out, err := s.trading.Cancel(ctx, u.ID, ref)
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": toWireOrder(out)})
}

// handleAmendOrder moves or resizes an order that has not filled.
//
// The alternative is cancel and replace, which is what the browser did before
// this route existed, and it is worse in two ways that cost money: there is a
// window between the two calls with nothing resting, and the replacement joins
// the queue at the back of its price. An amendment is one call at the venue and
// keeps the order's identity, which is also what lets the bracket hanging off
// it stay attached.
//
// Every number is re-derived here. What the browser sends is what it drew on
// the chart, a price it dragged a line to, a size it computed from a risk,
// and it goes through the same rounding, the same minimums and the same
// side-of-the-market rules a new order does.
func (s *Server) handleAmendOrder(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}

	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	ref, err := s.resolveOrder(ctx, u.ID, c)
	if err != nil {
		s.answer(w, err)
		return
	}

	var req struct {
		Price        float64 `json:"price,omitempty"`
		TriggerPrice float64 `json:"trigger_price,omitempty"`
		Qty          float64 `json:"qty,omitempty"`
	}
	if !decodeJSON(w, r, &req, 4<<10, "could not read that amendment") {
		return
	}

	amended, err := s.trading.Amend(ctx, trading.AmendTicket{
		UserID: u.ID, Ref: ref,
		Price: req.Price, TriggerPrice: req.TriggerPrice, Qty: req.Qty,
	})
	if err != nil {
		s.answer(w, err)
		return
	}
	// With the bracket the entry holds, which a move leaves where it was. The
	// venue's answer knows nothing of it, and on a venue whose move is a cancel
	// and a new order (Propr) the new order reaches the tab off the stream
	// first, with no levels, so an answer without them left the target and
	// stop off the chart until the entry filled.
	out := toWireOrder(amended)
	if ref.Known {
		out.TakeProfit, out.StopLoss = ref.Row.TakeProfit, ref.Row.StopLoss
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": out})
}

// handleClosePosition closes one symbol, all of it or a share of it.

func (s *Server) handleClosePosition(c *gin.Context) {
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

	// How to get out, and how much of it. An absent body is the market close
	// this route used to be; only a body that is present and malformed is worth
	// refusing.
	var req struct {
		Type     string  `json:"type"`
		Price    float64 `json:"price"`
		Fraction float64 `json:"fraction"`
	}
	if r.Body != nil {
		if !decodeOptionalJSON(w, r, &req, 4<<10, "could not read that close") {
			return
		}
	}

	ctx, cancel := timeoutCtx(r, 45*time.Second)
	defer cancel()

	entry, err := s.trading.Close(ctx, trading.CloseTicket{
		UserID: u.ID, Venue: venue, Symbol: domain.Symbol(strings.ToUpper(c.Param("symbol"))),
		Type: req.Type, Price: req.Price, Fraction: req.Fraction,
	})
	if err != nil {
		s.answer(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"order": toWireOrder(entry)})
}

// handlePositions lists what is open, from the exchange.
func (s *Server) handlePositions(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	venue := domain.Venue(strings.ToLower(r.URL.Query().Get("venue")))
	if venue == "" {
		venue = domain.Venue(liveSelection(u.SelectedVenue))
	}
	// A venue that is switched off holds no positions here whatever the row in
	// the database says, so it answers the same as naming none at all.
	if !venue.Live() {
		writeJSON(w, http.StatusOK, map[string]any{"positions": []domain.Position{}})
		return
	}

	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()

	// Read now unless a tab is keeping the account current, see account.Fresh.
	snap, err := acct.Fresh(ctx, 2*time.Second)
	if err != nil {
		snap = acct.Snapshot()
		if live, lerr := acct.Trader().Positions(ctx); lerr == nil {
			snap.Positions = live
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"positions": snap.Positions, "orders": snap.Orders,
		"balance": snap.Balance, "state": snap.State,
	})
}

// handleOrderHistory serves the orders panel.
func (s *Server) handleOrderHistory(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	ctx, cancel := timeoutCtx(r, 15*time.Second)
	defer cancel()

	venue := domain.Venue(strings.ToLower(r.URL.Query().Get("venue")))
	rows, err := s.trading.History(ctx, u.ID, venue)
	if err != nil {
		s.answer(w, err)
		return
	}
	out := make([]wireOrder, 0, len(rows))
	for _, row := range rows {
		out = append(out, rowToWire(row))
	}
	writeJSON(w, http.StatusOK, map[string]any{"orders": out})
}

func rowToWire(row store.OrderRow) wireOrder {
	return wireOrder{
		ID: row.ID.String(), VenueOrderID: row.VenueOrderID, ClientOrderID: row.ClientOrderID,
		Venue: row.Venue, Symbol: row.Symbol, Purpose: row.Purpose,
		Side: row.Side, Type: row.Type, Price: row.Price, TriggerPrice: row.TriggerPrice,
		Qty: row.Qty, FilledQty: row.FilledQty, AvgPrice: row.AvgPrice,
		ReduceOnly: row.ReduceOnly, Status: row.Status, RejectReason: row.RejectReason,
		TakeProfit: row.TakeProfit, StopLoss: row.StopLoss,
		AtMS: row.SubmittedAt.UnixMilli(),
	}
}

// resolveOrder is trading.Service.ResolveOrder with the request's own words
// for which order: the id from the path, the venue and symbol from the query.
func (s *Server) resolveOrder(ctx context.Context, userID uuid.UUID, c *gin.Context) (trading.OrderRef, error) {
	return s.trading.ResolveOrder(ctx, userID, c.Param("id"), trading.OrderQuery{
		Venue: c.Query("venue"), Symbol: c.Query("symbol"),
	})
}
