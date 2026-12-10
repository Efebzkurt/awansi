// Package credentials is what happens to an exchange key: proving it works,
// sealing it, storing it, checking it again later, and forgetting it.
//
// It grew inside the server's exchange handlers, where connect and verify each
// carried their own copy of the preflight and the one narrow repair it
// allows. The deciding lives here now, once, and the server reads the request
// and writes the answer.
package credentials

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// Store is the part of the database a key lives in, and the selection that
// follows it.
type Store interface {
	CredentialID(ctx context.Context, userID uuid.UUID, venue domain.Venue) (uuid.UUID, error)
	Credential(ctx context.Context, userID uuid.UUID, venue domain.Venue) (store.Credential, error)
	SaveCredential(ctx context.Context, c store.Credential) error
	DeleteCredential(ctx context.Context, userID uuid.UUID, venue domain.Venue) error
	SetSelectedVenue(ctx context.Context, userID uuid.UUID, venue string) error
}

var _ Store = (*store.Store)(nil)

// Keyring seals a secret to one row and opens it again.
type Keyring interface {
	SealSecret(a secrets.AAD, s secrets.Secret) (secrets.Sealed, error)
	OpenSecret(sealed secrets.Sealed, a secrets.AAD) (secrets.Secret, error)
}

var _ Keyring = (*secrets.Keyring)(nil)

// Checker is a signed client built from one key, for the questions asked
// before it is held and whenever it is checked again.
type Checker interface {
	Preflight(ctx context.Context) (domain.KeyInfo, error)
	Close() error
}

var _ Checker = exchange.Trader(nil)

// Dialer builds a Checker for one key. Production is venues.Trader.
type Dialer func(domain.Venue, secrets.Secret) (Checker, error)

// Dropper closes a live account, which a withdrawn key must not keep open.
type Dropper interface {
	Drop(account.Key)
}

// Service is the key's lifecycle and what it depends on.
type Service struct {
	Store Store
	Keys  Keyring
	Dial  Dialer
	Hub   Dropper
	Log   *slog.Logger
}

// Connect stores a key, after proving it works and refusing the ones that
// should not be held.
//
// The order is deliberate: verify first, encrypt second, store third. A key
// that fails its preflight is never written down at all, so a mistyped secret
// leaves nothing behind to clean up.
func (s *Service) Connect(ctx context.Context, u store.User, venue domain.Venue,
	sec secrets.Secret) (store.Credential, error) {

	if !venues.Tradable(venue) {
		return store.Credential{}, refusal.New(refusal.Invalid,
			string(venue)+" cannot be traded from this terminal yet")
	}

	// Trimmed before validating: keys are pasted from a web page and arrive
	// with a trailing newline often enough that the venue's "invalid
	// signature" would otherwise be the user's first clue.
	sec = sec.Trim()
	if err := sec.Valid(); err != nil {
		return store.Credential{}, refusal.New(refusal.Invalid, err.Error())
	}

	// A key saved over another keeps the account chosen under it (see
	// SetCredentialAccount), so the check names the account that will trade.
	var chosen string
	if old, err := s.Store.Credential(ctx, u.ID, venue); err == nil {
		chosen = old.Account
	}
	info, _, err := s.check(ctx, u.ID, venue, sec, chosen)
	if err != nil {
		// A refusal here is the intended outcome for a dangerous key, so the
		// venue's own words go back to the user. Nothing has been stored.
		return store.Credential{}, err
	}

	// The id has to exist before sealing: it is part of the authenticated data,
	// which is what stops the row being useful anywhere else.
	credID, err := s.Store.CredentialID(ctx, u.ID, venue)
	if err != nil {
		s.Log.Error("credential id", "err", err)
		return store.Credential{}, refusal.New(refusal.Failed, "That key could not be saved. Please try again.")
	}

	cred := store.Credential{
		ID: credID, UserID: u.ID, Venue: venue,
		Last4: sec.Last4(), Permissions: info,
		Status: store.CredOK,
	}
	sealed, err := s.Keys.SealSecret(cred.AAD(), sec)
	if err != nil {
		s.Log.Error("sealing a credential", "err", err)
		return store.Credential{}, refusal.New(refusal.Failed, "That key could not be saved. Please try again.")
	}
	cred.Sealed = sealed
	now := time.Now()
	cred.VerifiedAt = &now

	if err := s.Store.SaveCredential(ctx, cred); err != nil {
		s.Log.Error("saving a credential", "err", err)
		return store.Credential{}, refusal.New(refusal.Failed, "That key could not be saved. Please try again.")
	}

	// A key saved over another replaces it in the live account too, which is
	// otherwise still signing with the one it was opened with. Renewing a
	// Hyperliquid API wallet retires the old agent at the venue the moment the
	// new one is approved, so that account would refuse every order until it
	// went idle. The next tab to ask opens it again with this key.
	s.Hub.Drop(account.Key{UserID: u.ID, Venue: venue})

	// Connecting an exchange is choosing it, unless another is already chosen.
	if u.SelectedVenue == "" {
		if err := s.Store.SetSelectedVenue(ctx, u.ID, string(venue)); err != nil {
			s.Log.Warn("selecting a venue", "err", err)
		}
	}

	s.Log.Info("exchange connected", "user", u.ID, "venue", venue)
	return cred, nil
}

// Verify re-runs preflight against a key already stored.
//
// Preflight used to run in one place, the connect, which made every answer it
// gives a fact about the moment a key was pasted and nothing after it. An API
// wallet is not fixed at that moment: it expires, or the next unnamed one
// approved replaces it. The key is already here and already decryptable by
// this process, so the question can be asked again without anybody handling a
// secret to do it.
//
// What it writes back is the checklist and the verified_at stamp. It never
// touches the sealed secret: the row is read and saved with the bytes it
// already had.
//
// saved says the credential returned was checked and written back, which is
// true of a key that failed its check as much as of one that passed: a key that
// has started failing is a thing the dialog has to be able to show.
func (s *Service) Verify(ctx context.Context, userID uuid.UUID,
	venue domain.Venue) (cred store.Credential, saved bool, err error) {

	cred, err = s.Store.Credential(ctx, userID, venue)
	if err != nil {
		return store.Credential{}, false,
			refusal.New(refusal.NotFound, "This exchange is not connected.")
	}
	sec, err := s.Keys.OpenSecret(cred.Sealed, cred.AAD())
	if err != nil {
		// Deliberately not the underlying error, the same as in the hub: it
		// tells a wrong user from a wrong venue, which no caller needs.
		s.Log.Error("a stored credential would not decrypt",
			"user", userID, "venue", venue, "err", err)
		return store.Credential{}, false, refusal.New(refusal.Failed,
			"your "+string(venue)+" key could not be read; reconnect it")
	}

	info, asked, checkErr := s.check(ctx, userID, venue, sec, cred.Account)
	if !asked {
		// No answer about the key itself: the client could not be built.
		// Nothing was learned, so nothing is written down.
		return store.Credential{}, false, checkErr
	}

	// The checklist is written down either way. A refusal that left the old
	// ticks in the database would have the panel claiming the account is
	// still what it was when the key arrived.
	cred.Permissions = info
	now := time.Now()
	cred.VerifiedAt = &now
	if checkErr != nil {
		cred.Status = store.CredFailed
		cred.StatusNote = checkErr.Error()
	} else {
		cred.Status = store.CredOK
		cred.StatusNote = ""
	}
	if sErr := s.Store.SaveCredential(ctx, cred); sErr != nil {
		s.Log.Error("saving a checked credential", "err", sErr)
	}
	return cred, true, checkErr
}

// Disconnect forgets a key.
//
// selected is the venue the user has chosen, which is cleared when it is the
// one going.
func (s *Service) Disconnect(ctx context.Context, userID uuid.UUID, venue domain.Venue, selected string) error {
	if err := s.Store.DeleteCredential(ctx, userID, venue); err != nil {
		if errors.Is(err, store.ErrNoCredential) {
			return refusal.New(refusal.NotFound, "This exchange is not connected.")
		}
		s.Log.Error("deleting a credential", "err", err)
		return refusal.New(refusal.Failed, "The exchange could not be disconnected. Please try again.")
	}

	// Dropping the row is not enough on its own: a live private socket is still
	// authenticated with the key that was just withdrawn.
	s.Hub.Drop(account.Key{UserID: userID, Venue: venue})

	if selected == string(venue) {
		if err := s.Store.SetSelectedVenue(ctx, userID, ""); err != nil {
			s.Log.Warn("clearing the selected venue", "err", err)
		}
	}

	s.Log.Info("exchange disconnected", "user", userID, "venue", venue)
	return nil
}

// Select points the terminal at one exchange, and returns the name as stored.
//
// Empty is a real choice: it means "no exchange", which reads as the default
// venue's public data downstream.
func (s *Service) Select(ctx context.Context, userID uuid.UUID, name string) (string, error) {
	if name != "" {
		venue, err := domain.ParseVenue(name)
		if err != nil {
			return "", refusal.New(refusal.Invalid, err.Error())
		}
		name = string(venue)
	}
	if err := s.Store.SetSelectedVenue(ctx, userID, name); err != nil {
		s.Log.Error("selecting a venue", "err", err)
		return "", refusal.New(refusal.Failed, "That could not be saved. Please try again.")
	}
	return name, nil
}

// check is the preflight connect and verify share: build a client from the
// key and ask the venue what it will allow.
//
// Every refusal carries the checklist as far as it got, under "permissions",
// which is what the dialog ticks off. asked says the refusal, if any, is the
// venue's answer about the key, rather than a client that could not be built.
//
// chosen is the account under the key that is traded, where a key reads more
// than one, so a check names that one rather than the venue's own choice.
func (s *Service) check(ctx context.Context, userID uuid.UUID, venue domain.Venue,
	sec secrets.Secret, chosen string) (info domain.KeyInfo, asked bool, err error) {

	c, err := s.Dial(venue, sec)
	if err != nil {
		return domain.KeyInfo{}, false, refusal.New(refusal.Invalid, err.Error())
	}
	defer c.Close()
	if u, ok := c.(account.AccountChooser); ok {
		u.UseAccount(chosen)
	}

	info, err = c.Preflight(ctx)
	if err != nil {
		return info, true, refused(err, info)
	}
	return info, true, nil
}

func refused(err error, info domain.KeyInfo) refusal.Error {
	return refusal.Error{
		Kind: refusal.Invalid, Msg: err.Error(),
		Extra: map[string]any{"permissions": info},
	}
}
