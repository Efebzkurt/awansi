package candles

// sessionMS is a VWAP session, the UTC day. The browser resets its VWAP on
// the same boundary; see SESSION_MS in the chart's vwap.js.
const sessionMS = 24 * 60 * 60 * 1000

// SessionSums is what a session VWAP has added up by some bar: the turnover,
// the volume, and the volume times the square of each bar's own VWAP, which
// is what its bands are measured from, with how many bars went into them.
//
// A range chart is sent the last fifteen hundred bars, and at a small span on
// a day the market moved a long way those begin hours after midnight. The
// browser started its VWAP from the first of them, so the line on a $100
// chart was the average since 08:34 while the 1m chart's was the day's, and
// the two disagreed by seven hundred dollars. With the session up to the
// first bar sent beside the bars, the browser starts from these instead of
// from zero, and every range size draws the day's VWAP.
type SessionSums struct {
	// Day is the session's start, in milliseconds since the epoch.
	Day      int64   `json:"day"`
	Turnover float64 `json:"q"`
	Volume   float64 `json:"v"`
	// SumSq is volume times the square of each bar's VWAP, turnover over
	// volume; a bar with no volume adds nothing.
	SumSq float64 `json:"sq"`
	Bars  int     `json:"n"`
}

func dayOf(ms int64) int64 { return ms - ((ms%sessionMS)+sessionMS)%sessionMS }

func (s *SessionSums) add(b Bar) {
	s.Turnover += b.QuoteVolume
	s.Volume += b.Volume
	if b.Volume > 0 {
		s.SumSq += b.QuoteVolume * b.QuoteVolume / b.Volume
	}
	s.Bars++
}

// dropFront takes the first n closed bars off, keeping what they added to the
// session the new first bar belongs to.
func (a *RangeAggregator) dropFront(n int) {
	day := dayOf(a.closed[n].OpenMS)
	if a.before.Day != day {
		a.before = SessionSums{Day: day}
	}
	for _, b := range a.closed[:n] {
		if dayOf(b.OpenMS) == day {
			a.before.add(b)
		}
	}
	a.closed = append(a.closed[:0], a.closed[n:]...)
}

// SessionBefore is the session so far before the first of History(limit):
// everything this aggregator folded on that bar's UTC day ahead of it. Nil
// when there are no bars, or when nothing of that day came before the first.
//
// It reaches back as far as what was folded, and a history is walked from a
// day and more of candles (see feed.seedRange), so on a market with that much
// history it reaches midnight.
func (a *RangeAggregator) SessionBefore(limit int) *SessionSums {
	if len(a.closed) == 0 {
		return nil
	}
	if limit <= 0 || limit > len(a.closed) {
		limit = len(a.closed)
	}
	start := len(a.closed) - limit
	day := dayOf(a.closed[start].OpenMS)
	out := SessionSums{Day: day}
	if a.before.Day == day {
		out = a.before
	}
	for _, b := range a.closed[:start] {
		if dayOf(b.OpenMS) == day {
			out.add(b)
		}
	}
	if out.Bars == 0 {
		return nil
	}
	return &out
}
