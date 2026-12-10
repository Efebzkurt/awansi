// Package trading is the order path with no transport in it: placing,
// closing, amending, cancelling and protecting, each a sequence of refusals
// that ends at a venue.
//
// It grew inside the HTTP server, where every handler read a request, decided
// a dozen things and shaped an answer. The deciding is what lives here. The
// server reads the request, calls one method, and spells the answer; a
// refusal carries its reason as a Kind rather than as a status code, so the
// same sequence could be driven from anything.
package trading

import (
	"context"
	"log/slog"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/google/uuid"
)

// InstrumentsFunc is one venue's public market listing, for the numbers a
// signed market list leaves out. See fillMinNotional.
type InstrumentsFunc func(ctx context.Context, v domain.Venue) ([]domain.Instrument, error)

// Service is the order path and what it depends on.
//
// The dependencies are fields rather than constructor arguments on purpose:
// the characterization tests in the server swap them one at a time, a price
// here, a ledger there, and a struct they can reach is what keeps those tests
// asserting what the daemon answers rather than how it was assembled.
type Service struct {
	// Acquire is one user's live venue connection. See AcquireFunc.
	Acquire AcquireFunc
	// Mark is the price an order is sized against. See MarkFunc.
	Mark MarkFunc
	// Instruments is the public listing. May be nil, and then nothing is
	// filled in from it.
	Instruments InstrumentsFunc
	// Ledger is this side's record of every order. Nil on a daemon without
	// accounts, where no route reaches it.
	Ledger Ledger
	Log    *slog.Logger

	// What tabs have asked about lately, see Observed.
	seen seenLimits
}

// New is a service with no accounts behind it yet, which is what a daemon is
// until the server's SetAuth gives it a hub and a ledger.
func New(mark MarkFunc, instruments InstrumentsFunc, log *slog.Logger) *Service {
	if log == nil {
		log = slog.Default()
	}
	return &Service{Acquire: NoAccounts, Mark: mark, Instruments: instruments, Log: log}
}

// Open is one user's live venue connection, or the refusal.
//
// Invalid rather than anything else because every reason acquire fails is
// something about this request: no key connected for this venue, a key that
// will not decrypt, a venue this daemon does not carry. The error text is the
// venue's or the hub's own and is passed through unchanged, since it is the
// only thing that says which of those it was.
//
// The release is the part worth naming: the hub is refcounted, and a caller
// that returns without calling it holds a venue socket open until the process
// ends. On a refusal it is a no-op, so deferring it is always safe.
func (s *Service) Open(userID uuid.UUID, v domain.Venue) (Account, func(), error) {
	acct, release, err := s.Acquire(account.Key{UserID: userID, Venue: v})
	if err != nil {
		return nil, func() {}, refuse(refusal.Invalid, err.Error())
	}
	return acct, release, nil
}

// refuse is refusal.New, for the use cases in this package.
func refuse(k refusal.Kind, msg string) error { return refusal.New(k, msg) }
