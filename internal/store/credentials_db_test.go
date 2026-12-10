package store

import (
	"context"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/google/uuid"
)

// The account chosen under a key is kept, names itself in the key's note, and
// stays chosen when the key is saved over (a reconnect, a re-check).
func TestCredentialAccountIsKept(t *testing.T) {
	s, uid := testStore(t)
	ctx := context.Background()
	cred := Credential{ID: uuid.New(), UserID: uid, Venue: domain.Propr, Status: CredOK,
		Sealed:      secrets.Sealed{Version: 1, Salt: []byte("s"), WrappedDEK: []byte("w"), Ciphertext: []byte("c")},
		Permissions: domain.KeyInfo{CanRead: true, Note: "Trading Silver 50,000"}}
	if err := s.SaveCredential(ctx, cred); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Credential(ctx, uid, domain.Propr); got.Account != "" {
		t.Fatalf("a new key chose %q, want the automatic choice", got.Account)
	}
	if err := s.SetCredentialAccount(ctx, uid, domain.Propr, "urn:prp-account:B", "Trading Free Trial 5,000"); err != nil {
		t.Fatal(err)
	}
	got, err := s.Credential(ctx, uid, domain.Propr)
	if err != nil || got.Account != "urn:prp-account:B" || got.Permissions.Note != "Trading Free Trial 5,000" || !got.Permissions.CanRead {
		t.Fatalf("%+v %v", got, err)
	}
	if err := s.SaveCredential(ctx, cred); err != nil {
		t.Fatal(err)
	}
	if got, _ := s.Credential(ctx, uid, domain.Propr); got.Account != "urn:prp-account:B" {
		t.Fatalf("saving the key over it lost the choice: %q", got.Account)
	}
	if err := s.SetCredentialAccount(ctx, uuid.New(), domain.Propr, "x", ""); err != ErrNoCredential {
		t.Fatalf("no key: %v, want ErrNoCredential", err)
	}
}
