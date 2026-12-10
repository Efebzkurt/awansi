package server

import (
	"fmt"
	"math"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// connection is the public view of a stored credential.
//
// A projection rather than the row, and that is the point: store.Credential
// holds the ciphertext and secrets.Secret refuses to marshal at all, so there
// is no path from here to a key on the wire even by accident.
type connection struct {
	Venue      domain.Venue   `json:"venue"`
	Status     string         `json:"status"`
	Note       string         `json:"note,omitempty"`
	KeyLast4   string         `json:"key_last4,omitempty"`
	Perms      domain.KeyInfo `json:"permissions"`
	VerifiedAt int64          `json:"verified_at,omitempty"`
}

func toConnection(c store.Credential) connection {
	out := connection{
		Venue: c.Venue, Status: c.Status, Note: c.StatusNote,
		KeyLast4: c.Last4, Perms: c.Permissions,
	}
	if c.VerifiedAt != nil {
		out.VerifiedAt = c.VerifiedAt.UnixMilli()
	}
	return out
}

// handleExchanges lists the venues this user has connected, and the ones they
// could.
func (s *Server) handleExchanges(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	ctx, cancel := timeoutCtx(r, 15*time.Second)
	defer cancel()

	creds, err := s.auth.Store.Credentials(ctx, u.ID)
	if err != nil {
		s.log.Error("listing credentials", "err", err)
		writeErr(w, http.StatusInternalServerError, "Your exchanges could not be loaded. Please try again.")
		return
	}

	// A key for a venue this terminal no longer trades is not shown: a row left
	// in the database from before is not a live connection.
	out := make([]connection, 0, len(creds))
	for _, c := range creds {
		if !domain.Venue(c.Venue).Live() || !s.venueAllowed(u, domain.Venue(c.Venue)) {
			continue
		}
		out = append(out, toConnection(c))
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"connected": out,
		"supported": s.allowedVenues(u),
		"selected":  liveSelection(u.SelectedVenue),
	})
}

type connectRequest struct {
	Venue     string `json:"venue"`
	APIKey    string `json:"api_key"`
	APISecret string `json:"api_secret"`
}

type selectVenueRequest struct {
	Venue string `json:"venue"`
}

// handleBalances answers the header: every connected venue, and the total.
//
// Every venue rather than only the selected one, because the requirement is a
// total across all of them. A venue that cannot be reached is reported with its
// error rather than dropped, a total that quietly loses a venue is worse than
// one that says which it could not read.
func (s *Server) handleBalances(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	creds, err := s.auth.Store.Credentials(ctx, u.ID)
	if err != nil {
		s.log.Error("listing credentials", "err", err)
		writeErr(w, http.StatusInternalServerError, "Your exchanges could not be loaded. Please try again.")
		return
	}

	venues := make([]domain.Venue, 0, len(creds))
	for _, c := range creds {
		if c.Status == store.CredOK && c.Venue.Live() {
			venues = append(venues, c.Venue)
		}
	}
	if len(venues) == 0 {
		writeJSON(w, http.StatusOK, map[string]any{
			"balances": []domain.VenueBalance{}, "total": 0,
		})
		return
	}

	// ?fresh=1 is the header's refresh button. Everything else takes the
	// reading the private connection already has, which is at most a
	// reconcile tick old and costs the venue nothing.
	balances := s.auth.Hub.Balances(ctx, u.ID, venues, r.URL.Query().Get("fresh") == "1")

	var total float64
	for _, b := range balances {
		// A venue that errored contributes nothing rather than a zero that
		// looks like a real reading.
		if b.Error == "" {
			total += b.Worth()
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"balances": balances, "total": total,
		"selected": liveSelection(u.SelectedVenue),
	})
}

// handleMarginTypes answers how each market on one venue is margined.
//
// Beside handleLeverage because it is the same shape of question: per symbol,
// signed, and therefore per user. The two are the pair of settings the venue
// scopes to a market rather than to an account, which is why the ticket shows
// them together.
//
// An empty map is a real answer, not a failure: a key that cannot read its own
// settings leaves the control showing nothing rather than guessing that a
// market is cross.
func (s *Server) handleMarginTypes(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(r.URL.Query().Get("venue"))))
	if err != nil {
		sel := liveSelection(u.SelectedVenue)
		if sel == "" {
			writeJSON(w, http.StatusOK, map[string]any{"modes": map[string]string{}})
			return
		}
		venue = domain.Venue(sel)
	}

	ctx, cancel := timeoutCtx(r, 40*time.Second)
	defer cancel()

	acct, release, err := s.trading.Open(u.ID, venue)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "modes": map[string]string{}})
		return
	}
	defer release()

	// The market on screen, read even with nothing open on it. Without this a
	// flat market had no mode, the control for it was not drawn, and the one
	// state in which a venue lets the mode change was the one it was hidden in.
	// A market that cannot be read is left out, as before.
	if sym := domain.Symbol(strings.ToUpper(strings.TrimSpace(r.URL.Query().Get("symbol")))); sym != "" {
		if _, err := acct.MarketSetting(ctx, sym); err != nil {
			s.log.Debug("reading one market's setting", "symbol", sym, "err", err)
		}
	}

	modes := acct.MarginTypes(ctx)
	if modes == nil {
		modes = map[domain.Symbol]string{}
	}
	// Each market's leverage rides along: the venue answers both in one reply,
	// and both are the per-market settings the ticket shows.
	leverages := acct.Leverages(ctx)
	if leverages == nil {
		leverages = map[domain.Symbol]int{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "modes": modes, "leverages": leverages})
}

type marginTypeRequest struct {
	Venue  string `json:"venue"`
	Symbol string `json:"symbol"`
	// Mode is "cross" or "isolated". The state wanted rather than a toggle, so
	// two tabs cannot land on opposite answers.
	Mode string `json:"mode"`
}

// handleMarginType puts one market into cross or isolated.
//
// Per market, which is the whole shape of this setting: there is no
// account-wide value to set, and this is why the control lives in the
// ticket beside leverage rather than in the exchange dialog beside the key.
//
// The venue refuses the change while that market has a position open, and the
// trader turns that into a sentence.
func (s *Server) handleMarginType(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	var req marginTypeRequest
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(req.Venue)))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	sym := domain.Symbol(strings.ToUpper(strings.TrimSpace(req.Symbol)))
	if sym == "" {
		writeErr(w, http.StatusBadRequest, "Choose a market first.")
		return
	}
	mode := strings.ToLower(strings.TrimSpace(req.Mode))
	if mode != domain.MarginCross && mode != domain.MarginIsolated {
		writeErr(w, http.StatusBadRequest, "Margin mode must be Cross or Isolated.")
		return
	}

	ctx, cancel := timeoutCtx(r, 40*time.Second)
	defer cancel()

	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()

	if err := acct.Trader().SetMarginType(ctx, sym, mode); err != nil {
		// 409: the common failure is a market with something open, which is the
		// user's to resolve rather than a fault here.
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	// So the control shows the new word at once rather than the old one until
	// the cache expires.
	acct.NoteMarginType(sym, mode)

	writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "symbol": sym, "mode": mode})
}

// marginAdjustRequest is how much margin to move, and which way.
//
// Signed, and the sign is the whole of the direction: positive adds to the
// position's own margin, negative takes it off. One field rather than an amount
// and a word, because the venue's own request is one field and a type, and two
// places to say the same thing is two places for them to disagree.
//
// No idempotency here, and none is possible: the exchange takes a transfer
// rather than a balance, so a second send moves the money a second time. That
// is why nothing retries this, and why a change that timed out is reported as
// unknown rather than as failed.
type marginAdjustRequest struct {
	Amount float64 `json:"amount"`
}

// handleAdjustMargin adds margin to one isolated position, or takes it off.
//
// The only thing this terminal sends that is neither an order nor a setting: it
// moves money behind a position that is already open, which moves that
// position's liquidation price without touching its size. Isolated only,
// because a cross position is backed by the account and has no margin of its
// own to change.
//
// Both guards in front of the venue, the position and its margin mode, are
// checked against the exchange's own answer rather than against anything the
// browser sent. A tab that has been open since before somebody switched the
// market to cross in Hyperliquid's own app would otherwise ask for a transfer
// that comes back refused.
func (s *Server) handleAdjustMargin(c *gin.Context) {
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
	sym := domain.Symbol(strings.ToUpper(c.Param("symbol")))

	var req marginAdjustRequest
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}
	if req.Amount == 0 || math.IsNaN(req.Amount) || math.IsInf(req.Amount, 0) {
		writeErr(w, http.StatusBadRequest, "Enter an amount of margin.")
		return
	}

	ctx, cancel := timeoutCtx(r, 40*time.Second)
	defer cancel()

	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()

	pos, err := s.trading.OpenPosition(ctx, acct, sym)
	if err != nil {
		s.answer(w, err)
		return
	}
	if pos.MarginMode != domain.MarginIsolated {
		writeErr(w, http.StatusConflict, fmt.Sprintf(
			"your %s position is margined cross, so it draws on the whole account "+
				"and has no margin of its own. Only an isolated position has margin "+
				"to add or remove", sym))
		return
	}

	acct.Touch()
	if err := acct.Trader().AdjustMargin(ctx, sym, req.Amount); err != nil {
		// 409: the failures here are the venue's answer about this position,
		// not a fault of this daemon, and each one arrives as a sentence.
		writeErr(w, http.StatusConflict, err.Error())
		return
	}

	out := map[string]any{"venue": venue, "symbol": sym, "amount": req.Amount}
	// The position as the venue holds it now, so the row that asked for the
	// change shows the new margin and the new liquidation price at once rather
	// than the old ones until a frame arrives. Best effort: the transfer
	// happened whether or not this listing does.
	if live, err := acct.Trader().Positions(ctx); err == nil {
		for _, p := range live {
			if p.Symbol == sym {
				out["position"] = p
				break
			}
		}
	}
	writeJSON(w, http.StatusOK, out)
}

type leverageRequest struct {
	Venue    string `json:"venue"`
	Symbol   string `json:"symbol"`
	Leverage int    `json:"leverage"`
}

// handleSetLeverage sets one market's leverage at the venue.
//
// Per market, like the margin type above and for the same reason: there is no
// account-wide leverage, every pair carries its own, and a change here is the
// same change as one made in Hyperliquid's own app.
//
// Over the market's ceiling is refused here, in words, where the ceiling is
// known. Anything else the venue refuses, a lower multiplier the margin behind
// an open position cannot carry, comes back as its own sentence.
func (s *Server) handleSetLeverage(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	var req leverageRequest
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(req.Venue)))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	sym := domain.Symbol(strings.ToUpper(strings.TrimSpace(req.Symbol)))
	if sym == "" {
		writeErr(w, http.StatusBadRequest, "Choose a market first.")
		return
	}
	if req.Leverage < 1 {
		writeErr(w, http.StatusBadRequest, "Leverage must be at least 1x.")
		return
	}

	ctx, cancel := timeoutCtx(r, 40*time.Second)
	defer cancel()

	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()

	if most := acct.LeverageLimits(ctx)[sym]; most > 0 && req.Leverage > most {
		writeErr(w, http.StatusBadRequest, fmt.Sprintf("the most %s allows is %dx", sym, most))
		return
	}
	if err := acct.Trader().SetLeverage(ctx, sym, req.Leverage); err != nil {
		writeErr(w, http.StatusConflict, err.Error())
		return
	}
	// So the ticket shows the new figure at once, rather than the old one until
	// the cache expires.
	acct.NoteLeverage(sym, req.Leverage)

	writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "symbol": sym, "leverage": req.Leverage})
}

// handleLeverage answers the per-symbol leverage ceiling for one venue.
//
// A separate endpoint rather than a field on /api/symbols, because the two have
// different owners. The instrument list is public and shared by every user and
// every tab; this needs a signature, so it is per user and cannot go in that
// cache without leaking one account's request into everybody's copy.
//
// The public list already carries the ceiling, but asking here as well means
// the browser has one code path for the figure it sizes against.
func (s *Server) handleLeverage(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	venue, err := domain.ParseVenue(strings.ToLower(strings.TrimSpace(r.URL.Query().Get("venue"))))
	if err != nil {
		// No venue named, so the user's selection answers for them. A selection
		// on a venue that is switched off is no selection, and the slider keeps
		// the public ceiling.
		sel := liveSelection(u.SelectedVenue)
		if sel == "" {
			writeJSON(w, http.StatusOK, map[string]any{"limits": map[string]int{}})
			return
		}
		venue = domain.Venue(sel)
	}

	ctx, cancel := timeoutCtx(r, 50*time.Second)
	defer cancel()

	acct, release, err := s.trading.Open(u.ID, venue)
	if err != nil {
		// No key connected for that venue. Not an error the UI should shout
		// about, the slider simply keeps the public ceiling.
		writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "limits": map[string]int{}})
		return
	}
	defer release()

	limits := acct.LeverageLimits(ctx)
	if limits == nil {
		limits = map[domain.Symbol]int{}
	}
	// The ladders as well as their tops, for the leverage dialog's "how big can
	// the position be at this multiplier". Read off the same cache as the limits,
	// so asking for both costs the venue one request.
	tiers := acct.LeverageTiers(ctx)
	if tiers == nil {
		tiers = map[domain.Symbol][]domain.LeverageTier{}
	}
	writeJSON(w, http.StatusOK, map[string]any{"venue": venue, "limits": limits, "tiers": tiers})
}
