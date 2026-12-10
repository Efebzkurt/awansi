package server

import (
	"net/http"
	"strconv"
)

// The caps. Deliberately generous for a person and tight against a loop.
const (
	// maxOrdersPerMinute bounds one account's order entry.
	//
	// A trader clicking fast sends a handful; a bug sends thousands. The number
	// that matters is not the user's comfort but the venue's: one server IP
	// carries every account's signed requests, and the exchange bans the IP
	// rather than throttling the account that caused it. So this protects the
	// other users of this deployment more than it protects the one it stops.
	maxOrdersPerMinute = 60

	// maxPublicPerMinute bounds the unauthenticated endpoints that cost an
	// upstream call, candles, symbols, tickers. These proxy to the venue on a
	// cache miss, so an open loop against them spends this daemon's public rate
	// budget and takes the charts down for everybody.
	maxPublicPerMinute = 240

	// maxInvoicesPerMinute bounds how fast one account can mint payment
	// amounts. The scarce thing behind this route is not CPU but the amount
	// space itself: every open invoice holds one of a hundred distinct amounts
	// per chain, so a tab clicking in a loop is a tab exhausting everybody.
	maxInvoicesPerMinute = 6
)

// overOrderRate counts one change to an account against maxOrdersPerMinute
// and, when it is over, writes the refusal and says so.
//
// Counted before anything else a handler does, so a loop is stopped at the
// door rather than after it has opened a credential and called a venue. The
// sentence is the caller's, since placing and moving a stop are read by
// somebody in different moments.
func (s *Server) overOrderRate(w http.ResponseWriter, key, msg string) bool {
	ok, retry := s.orderRate.Allow(key)
	if ok {
		return false
	}
	s.log.Warn("order rate limit", "user", key, "retry_in", retry)
	w.Header().Set("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
	writeErr(w, http.StatusTooManyRequests, msg)
	return true
}
