package server

import (
	"context"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
)

// tapeLinger is how long a market the trades widget has left stays held.
//
// The widget's market is picked from a list, and a reader looking for one
// passes through others on the way. Let go at once, each of those was a
// subscribe and an unsubscribe sent to the venue, which counts the messages
// it is sent; held a little longer, going back to the last market finds its
// prints still there. A var so a test can shorten it.
var tapeLinger = 30 * time.Second

// setTape records the market this tab's trades widget shows, on one venue.
//
// The hold is on the watchlist's board, which follows trades on every market
// somebody lists, so a market already on a list costs the venue nothing more
// and one that is not costs one subscription however many tabs pick it. An
// empty symbol is the widget gone from the desk.
//
// The new hold is taken before the old one goes, as setWatch does, and the
// old one goes after tapeLinger. Under a context that outlives the read loop:
// releasing is what sends the unsubscribe, and the tab may have closed by
// then.
func (s *session) setTape(ctx context.Context, venue domain.Venue, symbol string) {
	if venue == "" {
		venue = venues.Default
	}
	sym := domain.Symbol(strings.ToUpper(strings.TrimSpace(symbol)))

	// The same market asked for again holds nothing new, but is answered from
	// the start all the same: the tab clears its list whenever it asks, a page
	// drawn again on the same socket among them, and a tab told nothing would
	// sit on an empty list until the market next traded.
	s.mu.Lock()
	same := sym == s.tapeSym && venue == s.tapeVenue
	if same {
		s.tapeSent = 0
	}
	s.mu.Unlock()
	if same {
		return
	}

	var hold func()
	if b := s.srv.board(venue); b != nil && sym != "" {
		hold = b.Watch(context.WithoutCancel(ctx), []domain.Symbol{sym})
	}

	s.mu.Lock()
	old := s.tapeRel
	s.tapeSym, s.tapeVenue, s.tapeRel = sym, venue, hold
	// From the start of what the board holds: a market picked again shows its
	// recent prints at once rather than an empty list.
	s.tapeSent = 0
	s.mu.Unlock()

	if old != nil {
		time.AfterFunc(tapeLinger, old)
	}
}

// newTape is the prints on the widget's market this tab has not been sent.
// Called from the write loop only.
func (s *session) newTape() (domain.Venue, domain.Symbol, []feed.TapePrint) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.tapeSym == "" {
		return "", "", nil
	}
	b := s.srv.board(s.tapeVenue)
	if b == nil {
		return "", "", nil
	}
	prints := b.TapeSince(s.tapeSym, s.tapeSent)
	if len(prints) > 0 {
		s.tapeSent = prints[len(prints)-1].Seq
	}
	return s.tapeVenue, s.tapeSym, prints
}
