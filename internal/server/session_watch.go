package server

import (
	"context"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
)

// watchEvery is how often the watchlist's prices go out.
//
// Slower than the coalescing tick above, because the two panels are read
// differently. A chart is watched: the forming candle has to move continuously
// or it looks stalled. A list of twenty markets is scanned, you look at it,
// find the row that moved, and look away, and twenty figures redrawn fifteen
// times a second is a panel you cannot read a single number off.
const watchEvery = 250 * time.Millisecond

// maxWatch caps the watchlist a tab can ask for. Generous: these cost a map
// lookup each, and the panel's own list is twenty.
const maxWatch = 200

// setWatch records the symbols this tab wants prices for, on one venue.
//
// The board is asked for them before the old hold is released, so a list edited
// by one row does not unsubscribe and resubscribe the nineteen that did not
// change, the reference counts never reach zero, and the socket sees one
// small SUBSCRIBE rather than a teardown and a rebuild.
//
// The venue matters more than it looks. This list is also what the order path
// prices against: a symbol nothing is watching has no last trade on file, and
// an order on it is refused rather than sized against a market this daemon is
// not receiving. The browser therefore includes every charted symbol and every
// open position in what it sends here.
func (s *session) setWatch(ctx context.Context, venue domain.Venue, want []string) {
	if venue == "" {
		venue = venues.Default
	}
	syms := symbolList(want)

	var hold func()
	if b := s.srv.board(venue); b != nil {
		hold = b.Watch(ctx, syms)
	}

	s.mu.Lock()
	old := s.watchRel
	s.watch, s.watchRel, s.watchVenue = syms, hold, venue
	s.mu.Unlock()

	if old != nil {
		old()
	}
}

// setMarks records the markets this tab wants the mark on, the way setWatch
// records its watchlist: the new hold is taken before the old one goes.
func (s *session) setMarks(ctx context.Context, venue domain.Venue, want []string) {
	if venue == "" {
		venue = venues.Default
	}
	syms := symbolList(want)

	var hold func()
	if b := s.srv.markBoard(venue); b != nil {
		hold = b.Watch(ctx, syms)
	}

	s.mu.Lock()
	old := s.marksRel
	s.marks, s.marksRel, s.marksVenue = syms, hold, venue
	s.mu.Unlock()

	if old != nil {
		old()
	}
}

// newMarks is each mark this tab wants that is newer than the last one it was
// sent for that market. Called from the write loop only; see marksSent.
func (s *session) newMarks() (domain.Venue, []domain.Funding) {
	s.mu.Lock()
	syms, venue := s.marks, s.marksVenue
	s.mu.Unlock()
	b := s.srv.markBoard(venue)
	if len(syms) == 0 || b == nil {
		return venue, nil
	}
	if s.marksSent == nil || s.marksSentOn != venue {
		s.marksSent, s.marksSentOn = make(map[domain.Symbol]int64, len(syms)), venue
	}
	var out []domain.Funding
	for _, m := range b.Marks(syms) {
		if m.AtMS > s.marksSent[m.Symbol] {
			s.marksSent[m.Symbol] = m.AtMS
			out = append(out, m)
		}
	}
	return venue, out
}

// symbolList is a tab's list of markets as symbols: upper case, each once, and
// no more than maxWatch of them.
func symbolList(want []string) []domain.Symbol {
	if len(want) > maxWatch {
		want = want[:maxWatch]
	}
	syms := make([]domain.Symbol, 0, len(want))
	seen := make(map[domain.Symbol]struct{}, len(want))
	for _, w := range want {
		sym := domain.Symbol(strings.ToUpper(w))
		if sym == "" {
			continue
		}
		if _, dup := seen[sym]; dup {
			continue
		}
		seen[sym] = struct{}{}
		syms = append(syms, sym)
	}
	return syms
}

// watchRows is the watchlist as it stands right now.
//
// Two sources, because no single stream on this venue carries both halves. The
// price is the live mid off the board; the 24h open is the venue's own, cached
// from REST. Subtracting one from the other is what makes the change figures
// move with the price rather than lag it by a poll, the alternative was a
// price from a second ago beside a percentage computed from a different one.
//
// A symbol the board has not seen yet is left out rather than sent at zero. The
// panel draws "--" for a row it has no number for, which is the truth; a zero
// would draw a market that had fallen a hundred percent.
func (s *session) watchRows() []wireTicker {
	s.mu.Lock()
	syms := s.watch
	venue := s.watchVenue
	s.mu.Unlock()
	if venue == "" {
		venue = venues.Default
	}
	board := s.srv.board(venue)
	if len(syms) == 0 || board == nil {
		return nil
	}

	mids := board.Last(syms)
	if len(mids) == 0 {
		return nil
	}
	opens := s.srv.tickerOpens(venue)

	out := make([]wireTicker, 0, len(mids))
	for _, sym := range syms {
		px, ok := mids[sym]
		if !ok {
			continue
		}
		row := wireTicker{Symbol: sym, Last: px}
		if o := opens[sym]; o > 0 {
			row.Change = px - o
			row.ChangePct = (px - o) / o * 100
		}
		out = append(out, row)
	}
	return out
}
