package server

import (
	"errors"
	"net/http"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trading"
)

// openAccount is one user's live venue connection, or the refusal written.
//
// Every handler that talks to a venue wrote the same six lines: acquire,
// refuse with 400 and the error as it came, defer the release. The release is
// the part worth naming, the hub is refcounted and a handler that returns
// without calling it holds a venue socket open until the process ends, and a
// handler that forgets to defer it is a leak nothing reports. See
// trading.Service.Open for why 400.
func (s *Server) openAccount(w http.ResponseWriter, u store.User, v domain.Venue) (trading.Account, func(), bool) {
	acct, release, err := s.trading.Open(u.ID, v)
	if err != nil {
		s.answer(w, err)
		return nil, func() {}, false
	}
	return acct, release, true
}

// statusOf is how a refusal's reason is spelled over HTTP.
func statusOf(k refusal.Kind) int {
	switch k {
	case refusal.Invalid:
		return http.StatusBadRequest
	case refusal.NotFound:
		return http.StatusNotFound
	case refusal.Conflict:
		// Nothing is wrong with the request and the venue has not refused
		// anything; the state of the world will not take it now.
		return http.StatusConflict
	case refusal.Upstream:
		return http.StatusBadGateway
	}
	return http.StatusInternalServerError
}

// answer writes whatever a use case returned.
//
// An error that is not a refusal is a bug rather than a decision: something
// below returned a failure nobody classified. 500 is the honest answer, and the
// log line is how it gets noticed, because the alternative is inventing a
// status for an error whose meaning is not known here.
func (s *Server) answer(w http.ResponseWriter, err error) {
	var ref refusal.Error
	if !errors.As(err, &ref) {
		s.log.Error("an unclassified error reached the order path", "err", err)
		writeErr(w, http.StatusInternalServerError, "Something went wrong on our side. Please try again in a moment.")
		return
	}
	if len(ref.Extra) > 0 {
		body := make(map[string]any, len(ref.Extra)+1)
		for k, v := range ref.Extra {
			body[k] = v
		}
		body["error"] = ref.Msg
		writeJSON(w, statusOf(ref.Kind), body)
		return
	}
	writeErr(w, statusOf(ref.Kind), ref.Msg)
}
