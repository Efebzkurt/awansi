package server

import (
	"context"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// The order and trade history tabs.
//
// Both answer from the archive, after bringing it up to date, and both carry
// what the archive can vouch for beside the rows: the span they are complete
// for, and a notice for anything in the asked range they cannot show. See
// internal/account/history.go.

// historyFresh is how old the archive may be and be served without asking the
// exchange again. Short, because a tab is opened to see a fill that just
// happened; not zero, because every read is weight on an IP everybody shares.
const historyFresh = 20 * time.Second

// historian is the part of an account the history routes need.
type historian interface {
	RefreshHistory(ctx context.Context, fresh time.Duration) (pending bool, failed error, err error)
	TradesPage(ctx context.Context, from, to int64, sym domain.Symbol, cursor string) (account.HistoryPage[domain.TradeRecord], error)
	OrdersPage(ctx context.Context, from, to int64, sym domain.Symbol, cursor string) (account.HistoryPage[domain.OrderRecord], error)
	PositionsPage(ctx context.Context, from, to int64, sym domain.Symbol, cursor string) (account.HistoryPage[domain.PositionRecord], error)
}

func (s *Server) handleTradeHistory(c *gin.Context) {
	s.handleHistory(c, func(ctx context.Context, h historian, from, to int64, sym domain.Symbol, cursor string) (any, []account.Notice, error) {
		page, err := h.TradesPage(ctx, from, to, sym, cursor)
		return &page, page.Notices, err
	}, func(ctx context.Context, hs map[domain.Venue]historian, venues []domain.Venue, from, to int64, sym domain.Symbol, cursor string) (any, error) {
		page, err := account.MergeTradePages(venues, cursor, account.HistoryPageSize,
			func(v domain.Venue, c string) (account.HistoryPage[domain.TradeRecord], error) {
				return hs[v].TradesPage(ctx, from, to, sym, c)
			})
		return &page, err
	})
}

func (s *Server) handleOrderHistoryTab(c *gin.Context) {
	s.handleHistory(c, func(ctx context.Context, h historian, from, to int64, sym domain.Symbol, cursor string) (any, []account.Notice, error) {
		page, err := h.OrdersPage(ctx, from, to, sym, cursor)
		return &page, page.Notices, err
	}, func(ctx context.Context, hs map[domain.Venue]historian, venues []domain.Venue, from, to int64, sym domain.Symbol, cursor string) (any, error) {
		page, err := account.MergeOrderPages(venues, cursor, account.HistoryPageSize,
			func(v domain.Venue, c string) (account.HistoryPage[domain.OrderRecord], error) {
				return hs[v].OrdersPage(ctx, from, to, sym, c)
			})
		return &page, err
	})
}

// handlePositionHistory answers the position history tab: every position
// taken back to flat in the range. See account.PositionsPage.
func (s *Server) handlePositionHistory(c *gin.Context) {
	s.handleHistory(c, func(ctx context.Context, h historian, from, to int64, sym domain.Symbol, cursor string) (any, []account.Notice, error) {
		page, err := h.PositionsPage(ctx, from, to, sym, cursor)
		return &page, page.Notices, err
	}, func(ctx context.Context, hs map[domain.Venue]historian, venues []domain.Venue, from, to int64, sym domain.Symbol, cursor string) (any, error) {
		page := account.HistoryPage[domain.PositionRecord]{Rows: []domain.PositionRecord{}, Notices: []account.Notice{}, Symbols: []domain.Symbol{}}
		seen := map[domain.Symbol]bool{}
		for _, v := range venues {
			p, err := hs[v].PositionsPage(ctx, from, to, sym, cursor)
			if errors.Is(err, account.ErrNoHistory) {
				continue
			}
			if err != nil {
				return nil, err
			}
			for _, r := range p.Rows {
				r.Venue = v
				page.Rows = append(page.Rows, r)
			}
			for _, n := range p.Notices {
				n.Venue = v
				page.Notices = append(page.Notices, n)
			}
			for _, s := range p.Symbols {
				if !seen[s] {
					seen[s] = true
					page.Symbols = append(page.Symbols, s)
				}
			}
		}
		sort.SliceStable(page.Rows, func(i, j int) bool { return page.Rows[i].ClosedMS > page.Rows[j].ClosedMS })
		sort.Slice(page.Symbols, func(i, j int) bool { return page.Symbols[i] < page.Symbols[j] })
		page.Covered = &store.Interval{From: from, To: to}
		return &page, nil
	})
}

type historyRead func(ctx context.Context, h historian, from, to int64, sym domain.Symbol, cursor string) (any, []account.Notice, error)

// historyMerged reads one page across several venues. See account.MergeTradePages.
type historyMerged func(ctx context.Context, hs map[domain.Venue]historian, venues []domain.Venue, from, to int64, sym domain.Symbol, cursor string) (any, error)

// historyAnswer is what the page carries besides its rows. Set on the page
// itself, whichever kind it is.
func historyAnswer(page any, notices []account.Notice, pending, failed bool) {
	add := func(n []account.Notice) []account.Notice {
		if failed {
			n = append(n, account.Notice{Code: account.NoticeReadFailed})
		}
		return n
	}
	switch p := page.(type) {
	case *account.HistoryPage[domain.TradeRecord]:
		p.Notices, p.Pending = add(notices), pending
	case *account.HistoryPage[domain.OrderRecord]:
		p.Notices, p.Pending = add(notices), pending
	case *account.HistoryPage[domain.PositionRecord]:
		// Pending as well. The closed positions are worked out from the same
		// archive the refresh above is filling, and without it the tab showed
		// the archive as it stood when the tab was opened and never asked
		// again: the newest positions arrived on the second visit.
		p.Notices, p.Pending = add(notices), pending
	}
}

func (s *Server) handleHistory(c *gin.Context, read historyRead, merged historyMerged) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	q := r.URL.Query()
	from, to, err := historyRange(q.Get("from"), q.Get("to"), time.Now())
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	cursor := q.Get("cursor")
	sym, err := historySymbol(q.Get("symbol"))
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}

	venue := domain.Venue(strings.ToLower(q.Get("venue")))
	if venue == historyAllVenues {
		s.handleMergedHistory(w, r, u, merged, from, to, sym, cursor)
		return
	}
	if venue == "" {
		venue = domain.Venue(liveSelection(u.SelectedVenue))
	}
	if !venue.Live() {
		writeUnsupported(w)
		return
	}
	acct, release, ok := s.openAccount(w, u, venue)
	if !ok {
		return
	}
	defer release()
	h, ok := acct.(historian)
	if !ok {
		writeUnsupported(w)
		return
	}

	// Answered from the archive as it stands, never after waiting on the
	// exchange: a newer read is started if one is due, and pending tells the tab
	// to ask again shortly. The first page only; a later page continues a list
	// already on screen, and moving the archive under it would shift its rows.
	var pending, failed bool
	if cursor == "" {
		p, lastErr, err := h.RefreshHistory(r.Context(), historyFresh)
		switch {
		case errors.Is(err, account.ErrNoHistory):
			writeUnsupported(w)
			return
		case err != nil:
			s.log.Error("history coverage", "user", u.ID, "venue", venue, "err", err)
			writeErr(w, http.StatusInternalServerError, "Your history could not be loaded. Please try again.")
			return
		}
		pending, failed = p, lastErr != nil
	}

	ctx, cancel := timeoutCtx(r, 10*time.Second)
	defer cancel()
	page, notices, err := read(ctx, h, from, to, sym, cursor)
	if err != nil {
		s.log.Error("history page", "user", u.ID, "venue", venue, "err", err)
		writeErr(w, http.StatusInternalServerError, "Your history could not be loaded. Please try again.")
		return
	}
	historyAnswer(page, notices, pending, failed)
	writeJSON(w, http.StatusOK, page)
}

func writeUnsupported(w http.ResponseWriter) {
	writeJSON(w, http.StatusOK, map[string]any{
		"rows":    []any{},
		"notices": []account.Notice{{Code: account.NoticeUnsupported}},
	})
}

// historySymbol reads the market filter: empty for every market, otherwise a
// symbol in this project's own form, BTCUSDT. Anything else is refused rather
// than passed to a query as a name that could never match.
func historySymbol(s string) (domain.Symbol, error) {
	s = strings.ToUpper(strings.TrimSpace(s))
	if s == "" {
		return "", nil
	}
	if len(s) < 3 || len(s) > 40 {
		return "", errors.New("That is not a market name.")
	}
	for _, r := range s {
		if (r < 'A' || r > 'Z') && (r < '0' || r > '9') {
			return "", errors.New("That is not a market name.")
		}
	}
	return domain.Symbol(s), nil
}

// historyRange reads the asked range, in milliseconds.
//
// Both ends are required and the range has to make sense: a tab always knows
// what it is asking for, and a default chosen here would be a range nobody
// asked to see. The end may not be in the future, beyond a minute of clock
// difference between the browser and this machine.
func historyRange(fromS, toS string, now time.Time) (int64, int64, error) {
	from, err := strconv.ParseInt(fromS, 10, 64)
	if err != nil || from < 0 {
		return 0, 0, errors.New("The start of the range must be a time in milliseconds.")
	}
	to, err := strconv.ParseInt(toS, 10, 64)
	if err != nil || to < 0 {
		return 0, 0, errors.New("The end of the range must be a time in milliseconds.")
	}
	if to < from {
		return 0, 0, errors.New("The range ends before it starts.")
	}
	if limit := now.Add(time.Minute).UnixMilli(); to > limit {
		to = now.UnixMilli()
		if to < from {
			return 0, 0, errors.New("The range starts in the future.")
		}
	}
	return from, to, nil
}

// historyAllVenues asks for one list across every connected exchange, the way
// the positions and open orders beside it already are.
const historyAllVenues = "all"

// historyVenues is every venue whose history the list covers: those connected
// with a key that works, on a venue that is switched on, alphabetically so the
// order never depends on the database's.
func historyVenues(creds []store.Credential) []domain.Venue {
	seen := map[domain.Venue]bool{}
	var out []domain.Venue
	for _, c := range creds {
		if c.Status != store.CredOK || !c.Venue.Live() || seen[c.Venue] {
			continue
		}
		seen[c.Venue] = true
		out = append(out, c.Venue)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out
}

// handleMergedHistory answers a history tab across every connected venue.
//
// Each venue is opened and, on the first page, brought up to date exactly as
// a single-venue tab is; then one page is read from each and merged. A venue
// that cannot be opened or has no history is left out with a notice naming
// it, so one exchange being down does not empty the list.
func (s *Server) handleMergedHistory(w http.ResponseWriter, r *http.Request, u store.User,
	merged historyMerged, from, to int64, sym domain.Symbol, cursor string) {

	ctx, cancel := timeoutCtx(r, 10*time.Second)
	defer cancel()
	creds, err := s.auth.Store.Credentials(ctx, u.ID)
	if err != nil {
		s.log.Error("listing credentials for history", "user", u.ID, "err", err)
		writeErr(w, http.StatusInternalServerError, "Your history could not be loaded. Please try again.")
		return
	}

	hs := map[domain.Venue]historian{}
	var venues []domain.Venue
	var extra []account.Notice
	pending := false
	for _, v := range historyVenues(creds) {
		acct, release, err := s.trading.Open(u.ID, v)
		if err != nil {
			extra = append(extra, account.Notice{Code: account.NoticeReadFailed, Venue: v})
			continue
		}
		defer release()
		h, ok := acct.(historian)
		if !ok {
			continue
		}
		if cursor == "" {
			p, lastErr, err := h.RefreshHistory(r.Context(), historyFresh)
			switch {
			case errors.Is(err, account.ErrNoHistory):
				continue
			case err != nil:
				s.log.Error("history coverage", "user", u.ID, "venue", v, "err", err)
				extra = append(extra, account.Notice{Code: account.NoticeReadFailed, Venue: v})
				continue
			}
			pending = pending || p
			if lastErr != nil {
				extra = append(extra, account.Notice{Code: account.NoticeReadFailed, Venue: v})
			}
		}
		hs[v] = h
		venues = append(venues, v)
	}
	if len(venues) == 0 {
		writeUnsupported(w)
		return
	}

	page, err := merged(ctx, hs, venues, from, to, sym, cursor)
	if err != nil {
		s.log.Error("history page", "user", u.ID, "venue", historyAllVenues, "err", err)
		writeErr(w, http.StatusInternalServerError, "Your history could not be loaded. Please try again.")
		return
	}
	switch p := page.(type) {
	case *account.HistoryPage[domain.TradeRecord]:
		p.Notices, p.Pending = append(p.Notices, extra...), p.Pending || pending
	case *account.HistoryPage[domain.OrderRecord]:
		p.Notices, p.Pending = append(p.Notices, extra...), p.Pending || pending
	case *account.HistoryPage[domain.PositionRecord]:
		p.Notices, p.Pending = append(p.Notices, extra...), p.Pending || pending
	}
	writeJSON(w, http.StatusOK, page)
}
