package credentials

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// memStore is the credential table and the selection, in memory.
type memStore struct {
	creds    map[domain.Venue]store.Credential
	selected string
	saves    int
}

func (m *memStore) CredentialID(context.Context, uuid.UUID, domain.Venue) (uuid.UUID, error) {
	return uuid.New(), nil
}

func (m *memStore) Credential(_ context.Context, _ uuid.UUID, v domain.Venue) (store.Credential, error) {
	c, ok := m.creds[v]
	if !ok {
		return store.Credential{}, store.ErrNoCredential
	}
	return c, nil
}

func (m *memStore) SaveCredential(_ context.Context, c store.Credential) error {
	m.saves++
	m.creds[c.Venue] = c
	return nil
}

func (m *memStore) DeleteCredential(_ context.Context, _ uuid.UUID, v domain.Venue) error {
	if _, ok := m.creds[v]; !ok {
		return store.ErrNoCredential
	}
	delete(m.creds, v)
	return nil
}

func (m *memStore) SetSelectedVenue(_ context.Context, _ uuid.UUID, v string) error {
	m.selected = v
	return nil
}

// plainKeys seals by keeping the secret beside the bytes, which is enough to
// see that what is opened is what was sealed.
type plainKeys struct{ kept secrets.Secret }

func (k *plainKeys) SealSecret(_ secrets.AAD, s secrets.Secret) (secrets.Sealed, error) {
	k.kept = s
	return secrets.Sealed{}, nil
}

func (k *plainKeys) OpenSecret(secrets.Sealed, secrets.AAD) (secrets.Secret, error) {
	return k.kept, nil
}

// venue is a preflight that answers from a script.
type venue struct {
	answers []error // one per Preflight, the last repeating
	asked   int
	closed  bool
	// using is the account it was told to check, as a Propr key is.
	using *string
}

func (v *venue) UseAccount(id string) { v.using = &id }

func (v *venue) Preflight(context.Context) (domain.KeyInfo, error) {
	i := v.asked
	if i >= len(v.answers) {
		i = len(v.answers) - 1
	}
	v.asked++
	return domain.KeyInfo{}, v.answers[i]
}

func (v *venue) Close() error { v.closed = true; return nil }

type dropped struct{ keys []account.Key }

func (d *dropped) Drop(k account.Key) { d.keys = append(d.keys, k) }

func service(v *venue) (*Service, *memStore, *dropped) {
	st := &memStore{creds: map[domain.Venue]store.Credential{}}
	hub := &dropped{}
	return &Service{
		Store: st, Keys: &plainKeys{}, Hub: hub,
		Log:  slog.New(slog.NewTextHandler(io.Discard, nil)),
		Dial: func(domain.Venue, secrets.Secret) (Checker, error) { return v, nil },
	}, st, hub
}

func key() secrets.Secret {
	return secrets.Secret{APIKey: "abcdefghijklmnop\n", APISecret: "qrstuvwxyz012345"}
}

func kindOf(err error) refusal.Kind {
	var ref refusal.Error
	if errors.As(err, &ref) {
		return ref.Kind
	}
	return 0
}

func TestAKeyThatPassesIsStoredAndChosen(t *testing.T) {
	v := &venue{answers: []error{nil}}
	s, st, _ := service(v)
	cred, err := s.Connect(context.Background(), store.User{ID: uuid.New()}, domain.Hyperliquid, key())
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if cred.Status != store.CredOK || st.saves != 1 {
		t.Errorf("status %q after %d saves, want ok after 1", cred.Status, st.saves)
	}
	if st.selected != string(domain.Hyperliquid) {
		t.Errorf("selected %q, want the venue just connected", st.selected)
	}
	if !v.closed {
		t.Error("the client built for the preflight was left open")
	}
}

func TestAKeyThatFailsIsNeverWrittenDown(t *testing.T) {
	v := &venue{answers: []error{errors.New("withdrawals are enabled")}}
	s, st, _ := service(v)
	_, err := s.Connect(context.Background(), store.User{ID: uuid.New()}, domain.Hyperliquid, key())
	if kindOf(err) != refusal.Invalid {
		t.Fatalf("err = %v, want an Invalid refusal", err)
	}
	var ref refusal.Error
	errors.As(err, &ref)
	if _, ok := ref.Extra["permissions"]; !ok {
		t.Error("the refusal does not carry the checklist the dialog ticks off")
	}
	if st.saves != 0 {
		t.Errorf("a refused key was saved %d times", st.saves)
	}
}

// A key that has started failing is written down as failing, so the dialog can
// show it.
func TestVerifyWritesTheAnswerDownEitherWay(t *testing.T) {
	user := uuid.New()

	t.Run("failing now", func(t *testing.T) {
		v := &venue{answers: []error{errors.New("the key has expired")}}
		s, st, _ := service(v)
		st.creds[domain.Hyperliquid] = store.Credential{Venue: domain.Hyperliquid, Status: store.CredOK}
		cred, saved, err := s.Verify(context.Background(), user, domain.Hyperliquid)
		if err == nil || !saved || cred.Status != store.CredFailed || st.saves != 1 {
			t.Errorf("err %v saved %v status %q saves %d", err, saved, cred.Status, st.saves)
		}
	})

	t.Run("nothing connected", func(t *testing.T) {
		s, _, _ := service(&venue{answers: []error{nil}})
		if _, _, err := s.Verify(context.Background(), user, domain.Hyperliquid); kindOf(err) != refusal.NotFound {
			t.Errorf("err = %v, want NotFound", err)
		}
	})
}

func TestDisconnectDropsTheLiveAccountAndTheSelection(t *testing.T) {
	s, st, hub := service(&venue{answers: []error{nil}})
	user := uuid.New()
	st.creds[domain.Hyperliquid] = store.Credential{Venue: domain.Hyperliquid}
	st.selected = string(domain.Hyperliquid)

	if err := s.Disconnect(context.Background(), user, domain.Hyperliquid, st.selected); err != nil {
		t.Fatalf("disconnect: %v", err)
	}
	if len(hub.keys) != 1 || st.selected != "" {
		t.Errorf("dropped %v, selected %q; want the account dropped and the selection cleared",
			hub.keys, st.selected)
	}
	if err := s.Disconnect(context.Background(), user, domain.Hyperliquid, ""); kindOf(err) != refusal.NotFound {
		t.Errorf("second disconnect = %v, want NotFound", err)
	}
}

// A key saved over one already held replaces it in the live account too.
//
// Renewing a Hyperliquid API wallet approves a new agent under the same name,
// and the venue retires the old one on the spot. The account a tab was holding
// went on signing with the retired key until nobody had looked at it for ten
// minutes, refusing every order, and its periodic question about that key
// marked the fresh credential failed.
func TestConnectOverAKeyDropsTheLiveAccount(t *testing.T) {
	s, _, hub := service(&venue{answers: []error{nil}})
	user := uuid.New()
	if _, err := s.Connect(context.Background(), store.User{ID: user}, domain.Hyperliquid, key()); err != nil {
		t.Fatalf("connect: %v", err)
	}
	want := account.Key{UserID: user, Venue: domain.Hyperliquid}
	if len(hub.keys) != 1 || hub.keys[0] != want {
		t.Errorf("dropped %v, want %v", hub.keys, want)
	}
}

// A key that is refused leaves the account that is running alone.
func TestARefusedKeyLeavesTheLiveAccount(t *testing.T) {
	s, _, hub := service(&venue{answers: []error{errors.New("withdrawals are enabled")}})
	if _, err := s.Connect(context.Background(), store.User{ID: uuid.New()}, domain.Hyperliquid, key()); err == nil {
		t.Fatal("a refused key connected")
	}
	if len(hub.keys) != 0 {
		t.Errorf("dropped %v for a key that was never saved", hub.keys)
	}
}

// A key that reads more than one account is checked on the one chosen, so
// the note the check writes ("Trading Silver 50,000") names the account the
// terminal trades, not the venue's own pick. On a re-check and when a key is
// saved over the one that holds the choice.
func TestAChecksTheAccountChosen(t *testing.T) {
	user := uuid.New()
	v := &venue{answers: []error{nil}}
	s, st, _ := service(v)
	st.creds[domain.Hyperliquid] = store.Credential{Venue: domain.Hyperliquid, Status: store.CredOK, Account: "B"}
	if _, _, err := s.Verify(context.Background(), user, domain.Hyperliquid); err != nil {
		t.Fatal(err)
	}
	if v.using == nil || *v.using != "B" {
		t.Fatalf("re-check used %v, want B", v.using)
	}
	v.using = nil
	if _, err := s.Connect(context.Background(), store.User{ID: user}, domain.Hyperliquid, key()); err != nil {
		t.Fatal(err)
	}
	if v.using == nil || *v.using != "B" {
		t.Fatalf("connect over it used %v, want B", v.using)
	}
}
