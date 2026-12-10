package server

import (
	"context"
	"encoding/json"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
)

// noteLimit is how much of a tab's report is kept.
//
// It is text from a browser, so it is cut rather than trusted: the lines this
// is for read like "stale 41s: our socket, quiet 41s", and a tab that sent
// anything longer would be filling the log rather than describing a fault.
const noteLimit = 200

// clientMsg is anything the browser sends.
type clientMsg struct {
	T    string `json:"t"`
	Subs []sub  `json:"subs,omitempty"`

	// Watch is the tab's watchlist: the symbols it wants a live price for but
	// is not charting. Separate from Subs because the two cost different
	// things. A sub opens a feed, a socket, a book, an aggregator per
	// timeframe, and is capped at the number of panes. A watch is a lookup
	// against the board every tab already shares, so twenty of them are free
	// and none of them holds anything open.
	Watch []string `json:"watch,omitempty"`

	// Marks is the markets this tab holds a position on and is not charting,
	// whose mark it wants every second. See feed.NewMarkBoard.
	Marks []string `json:"marks,omitempty"`

	// Symbol is the market the trades widget is showing, on a "tape" message,
	// and empty when the widget is not on the desk. See setTape.
	Symbol string `json:"symbol,omitempty"`

	// Venue names the exchange a watch list belongs to. Boards are per venue,
	// and the same symbol on two of them is two different prices.
	Venue string `json:"venue,omitempty"`

	// Step is how wide a price band the tab wants its depth grouped into, as a
	// price rather than as a multiple of the tick. A price needs no agreement
	// about what a tick is on this symbol, and the tab already knows.
	Step float64 `json:"step,omitempty"`

	// Note is what the tab saw, in its own words, for the log.
	//
	// The corner of the terminal draws "Stale 41s" for two different faults: a
	// socket of ours that has gone quiet, which only the browser can measure,
	// and a venue feed whose age the daemon itself reported. Both are on the
	// screen and only one of them is in the log, so the browser says which it
	// was and the daemon writes it down beside its own account of the same
	// minute. Nothing acts on it; see noteLimit.
	Note string `json:"note,omitempty"`
}

func (s *session) readLoop(ctx context.Context) {
	for {
		_, raw, err := s.conn.Read(ctx)
		if err != nil {
			return
		}
		s.heard()
		var m clientMsg
		if json.Unmarshal(raw, &m) != nil {
			continue
		}
		switch m.T {
		case "subs":
			s.setSubs(ctx, m.Subs)

		case "watch":
			s.setWatch(ctx, domain.Venue(strings.ToLower(m.Venue)), m.Watch)

		case "marks":
			s.setMarks(ctx, domain.Venue(strings.ToLower(m.Venue)), m.Marks)

		case "tape":
			s.setTape(ctx, domain.Venue(strings.ToLower(m.Venue)), m.Symbol)

		case "depth":
			s.mu.Lock()
			s.depthStep = m.Step
			s.mu.Unlock()

		case "accounts":
			// Sent when the browser has just connected or disconnected a key.
			// The minute recheck would find it on its own; this is so the
			// balance appears when the dialog closes rather than up to a
			// minute later, which reads as a key that did not take.
			s.attachAccounts(ctx)

		case "note":
			// Logged and nothing else. What the browser saw is evidence about
			// a fault, not an instruction, so it never reaches the feeds, the
			// account or the socket's own state.
			if note := m.Note; note != "" {
				if len(note) > noteLimit {
					note = note[:noteLimit]
				}
				s.log.Info("a tab reports", "note", note)
			}

		case "ping":
			s.send(ctx, envelope{T: "pong"})
		}
	}
}
