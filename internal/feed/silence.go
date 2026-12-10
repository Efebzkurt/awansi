// The outage nothing logged.
//
// A venue socket is replaced when its read fails, and wsconn says so with the
// error that ended it. What it cannot say is the other shape of the same
// failure: a connection that stays open in this process and stops carrying
// frames. No read fails, so no retry happens, and the only record of it was
// the age climbing in a status frame on somebody's screen.
//
// So the status this feed already publishes four times a second is read here
// too, and the two moments worth a line, the quiet starting and the quiet
// ending, are picked out of that run. The decision is a plain function because
// the alternative is reading a log to find out whether a log would be written.

package feed

type silenceEvent int

const (
	silenceNone silenceEvent = iota
	silenceBegan
	silenceEnded
)

// silenceStep reports whether a socket is silent now, given whether it was,
// and which of the two transitions this status is.
//
// Silent means connected and stale together: the socket is up as far as this
// process knows and has carried nothing for staleAfterMS. A socket that is
// down is left alone, the reconnect logs that one with its cause.
func silenceStep(was bool, st *Status) (bool, silenceEvent) {
	now := st != nil && st.Connected && st.Stale
	switch {
	case now && !was:
		return true, silenceBegan
	case !now && was:
		return false, silenceEnded
	default:
		return now, silenceNone
	}
}
