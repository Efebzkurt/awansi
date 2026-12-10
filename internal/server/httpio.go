// The plumbing every handler in this package shares.
//
// Reading a request and writing an answer, and nothing about what the answer
// says. It collected in server.go beside the Server struct because that is
// where the first of it was written; it is here so that a handler looking for
// the shape of a refusal has one file to open.

package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
)

// timeoutCtx bounds one handler's upstream work.
//
// Derived from the request rather than from Background, which is the point: a
// tab that navigates away cancels its own request, and a handler waiting on an
// exchange should stop waiting rather than finish into a socket nobody is
// reading. Six handlers reached for context.WithTimeout directly and got the
// same thing; they go through here now so there is one place to look.
func timeoutCtx(r *http.Request, d time.Duration) (context.Context, context.CancelFunc) {
	return context.WithTimeout(r.Context(), d)
}
func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// writeErr is the answer nearly every refusal in this package gives.
//
// One key and one sentence, and the sentence is the whole of what somebody
// reads at the moment something did not work. Worth a name rather than the same
// map literal retyped at a hundred and thirty-three call sites, where the
// next one typed slightly differently would answer a shape the browser does
// not unwrap.
func writeErr(w http.ResponseWriter, code int, msg string) {
	writeJSON(w, code, map[string]string{"error": msg})
}

// decodeJSON reads a request body into v, under a cap.
//
// The cap is the reason this is a function. All eight callers had remembered
// http.MaxBytesReader, and a ninth that forgot it would be an unbounded read
// on a route that reaches an exchange, a failure that looks like nothing at
// all until somebody posts a large enough body. Named here, it cannot be left
// out.
//
// The size and the sentence stay arguments rather than becoming constants. They
// differ per route on purpose: a ticket is not a username, and the sentence is
// what a person reads when their request was not understood.
//
// v is a pointer rather than a type parameter because three of the callers
// decode into a struct declared where it is used, and naming those types to
// satisfy a generic would be a rename this change has no business making.
func decodeJSON(w http.ResponseWriter, r *http.Request, v any, max int64, msg string) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, max)).Decode(v); err != nil {
		writeErr(w, http.StatusBadRequest, msg)
		return false
	}
	return true
}

// decodeOptionalJSON is decodeJSON where no body at all is a valid request.
//
// One route wants it: closing a position with an empty body means all of it, so
// io.EOF is the absent-body case rather than a malformed one. A separate
// function rather than a flag, because a route that accepts an empty body is
// making a claim about its own defaults and should have to say so.
func decodeOptionalJSON(w http.ResponseWriter, r *http.Request, v any, max int64, msg string) bool {
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, max)).Decode(v); err != nil && !errors.Is(err, io.EOF) {
		writeErr(w, http.StatusBadRequest, msg)
		return false
	}
	return true
}

// liveOrDefault is a stored venue name, or the default when it is not one this
// daemon serves any more.
//
// A selection outlives the venue being switched on: the name sits in the users
// row until something changes it, and a terminal that answered every request
// with "unknown venue" because of a row written months ago would be broken by
// its own configuration. Falling back is the honest reading of a selection that
// can no longer be honoured.
func liveOrDefault(name string) domain.Venue {
	v := domain.Venue(strings.ToLower(strings.TrimSpace(name)))
	if v.Live() {
		return v
	}
	return venues.Default
}

// liveSelection is a stored selection, emptied when the venue is switched off.
//
// Empty already means "no exchange chosen" everywhere it is read, and a
// selection naming a venue this daemon no longer serves means the same thing in
// practice. Returning it as empty keeps one case where there would otherwise be
// two, and the browser already falls back from it.
func liveSelection(name string) string {
	if domain.Venue(strings.ToLower(strings.TrimSpace(name))).Live() {
		return name
	}
	return ""
}

// venueOf reads the exchange a request is about.
//
// Absent means the default rather than an error: every market-data endpoint
// works signed out, and an unauthenticated visitor names no venue at all.
func (s *Server) venueOf(r *http.Request) (domain.Venue, error) {
	name := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("venue")))
	if name == "" {
		// A signed-in user's selection, when they have one. This is what makes
		// the chart follow the exchange without every request naming it. A
		// selection for a venue since switched off reads as no selection: the
		// request did not name it, so nobody is being told no.
		if u, ok := UserFrom(r.Context()); ok && u.SelectedVenue != "" {
			return liveOrDefault(u.SelectedVenue), nil
		}
		return venues.Default, nil
	}
	v, err := domain.ParseVenue(name)
	if err != nil {
		return "", err
	}
	if _, err := s.reg.Market(v); err != nil {
		return "", err
	}
	return v, nil
}
