package secrets

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/binary"
	"errors"
	"fmt"

	"github.com/google/uuid"
)

// Purpose strings. Distinct per use, so two things derived from the same master
// never share key material.
const (
	purposeCredKEK = "tbd/cred-dek/v1"

	// AAD domain tags. Versioned, so a future change to what is authenticated
	// is a new tag rather than a silent reinterpretation of old rows.
	aadWrapTag = "tbd/cred/v1"
	aadDataTag = "tbd/secret/v1"
)

const (
	dekLen   = 32
	saltLen  = 16
	nonceLen = 12
)

// ErrWrongContext is returned when a sealed value will not open for the
// identity it was asked for. It is the same error whether the user id, the
// credential id, the venue or the ciphertext was wrong: all four mean the same
// thing to a caller, and saying which would tell an attacker how close they got.
var ErrWrongContext = errors.New("secrets: this credential does not belong to this account")

// AAD is the identity a sealed credential is bound to.
//
// This struct is the whole tenant-isolation argument. Every field is
// authenticated, not encrypted, but covered by the GCM tag, so a row moved
// to another user, relabelled to another venue, or swapped with a different
// credential of the same user will not decrypt. It fails closed, with no
// plaintext at all, rather than returning something wrong.
//
// The database is the first boundary: every query filters on user_id. This is
// the second, and it holds even when the first has been bypassed entirely,
// SQL injection, a stolen dump restored into an attacker's own instance, a
// mistaken UPDATE. Encryption at rest alone would not survive any of those,
// because the master key would happily decrypt a row that had been moved.
type AAD struct {
	UserID uuid.UUID
	CredID uuid.UUID
	Venue  string
}

func (a AAD) valid() error {
	if a.UserID == uuid.Nil {
		return fmt.Errorf("secrets: sealing needs a user id")
	}
	if a.CredID == uuid.Nil {
		return fmt.Errorf("secrets: sealing needs a credential id")
	}
	if a.Venue == "" {
		return fmt.Errorf("secrets: sealing needs a venue")
	}
	return nil
}

// bytes renders the AAD unambiguously.
//
// Length-prefixed rather than joined with a separator. A separator can appear
// inside a field, and then two different identities encode to the same bytes:
// ("ab", "c") and ("a", "bc") would authenticate each other's ciphertext. The
// venue is the field an attacker could influence the shape of, so this is not
// theoretical tidiness.
func (a AAD) bytes(tag string, version int, extra string) []byte {
	var b []byte
	put := func(s []byte) {
		b = binary.AppendUvarint(b, uint64(len(s)))
		b = append(b, s...)
	}
	put([]byte(tag))
	u := a.UserID
	c := a.CredID
	put(u[:])
	put(c[:])
	put([]byte(a.Venue))
	b = binary.AppendUvarint(b, uint64(version))
	put([]byte(extra))
	return b
}

// Sealed is one encrypted credential as it is stored.
//
// Three columns rather than one blob, because they have different lifetimes:
// rotating the master key rewrites WrappedDEK and Salt and leaves Ciphertext,
// which is the bulk of it and the part whose rewrite would need the plaintext,
// untouched.
type Sealed struct {
	Version    int
	Salt       []byte
	WrappedDEK []byte
	Ciphertext []byte
}

// Seal encrypts one credential payload under a fresh data key.
func (k *Keyring) Seal(a AAD, plaintext []byte) (Sealed, error) {
	return k.sealAs(k.active, a, plaintext)
}

func (k *Keyring) sealAs(version int, a AAD, plaintext []byte) (Sealed, error) {
	if err := a.valid(); err != nil {
		return Sealed{}, err
	}

	dek := make([]byte, dekLen)
	if _, err := rand.Read(dek); err != nil {
		return Sealed{}, fmt.Errorf("secrets: data key: %w", err)
	}
	salt := make([]byte, saltLen)
	if _, err := rand.Read(salt); err != nil {
		return Sealed{}, fmt.Errorf("secrets: salt: %w", err)
	}

	kek, err := k.DeriveSalted(version, salt, purposeCredKEK, dekLen)
	if err != nil {
		return Sealed{}, err
	}
	wrapped, err := gcmSeal(kek, dek, a.bytes(aadWrapTag, version, ""))
	if err != nil {
		return Sealed{}, fmt.Errorf("secrets: wrap data key: %w", err)
	}
	ct, err := gcmSeal(dek, plaintext, a.bytes(aadDataTag, version, ""))
	if err != nil {
		return Sealed{}, fmt.Errorf("secrets: encrypt: %w", err)
	}

	return Sealed{Version: version, Salt: salt, WrappedDEK: wrapped, Ciphertext: ct}, nil
}

// Open decrypts a sealed credential, or refuses.
func (k *Keyring) Open(s Sealed, a AAD) ([]byte, error) {
	if err := a.valid(); err != nil {
		return nil, err
	}
	if !k.Has(s.Version) {
		return nil, fmt.Errorf("secrets: this credential was sealed with master key "+
			"version %d, which is not loaded; set %s_V%d to read it",
			s.Version, EnvPrefix, s.Version)
	}
	kek, err := k.DeriveSalted(s.Version, s.Salt, purposeCredKEK, dekLen)
	if err != nil {
		return nil, err
	}
	dek, err := gcmOpen(kek, s.WrappedDEK, a.bytes(aadWrapTag, s.Version, ""))
	if err != nil {
		return nil, ErrWrongContext
	}
	pt, err := gcmOpen(dek, s.Ciphertext, a.bytes(aadDataTag, s.Version, ""))
	if err != nil {
		return nil, ErrWrongContext
	}
	return pt, nil
}

// Rewrap moves a sealed credential to the active master key version.
//
// The plaintext is decrypted and re-sealed, which needs both keys loaded. That
// is the cost of binding the AAD to the version: a version change alters the
// authenticated data, so the wrap cannot simply be re-encrypted in place. It is
// paid once per credential per rotation, in the background.
func (k *Keyring) Rewrap(s Sealed, a AAD) (Sealed, error) {
	if s.Version == k.active {
		return s, nil
	}
	pt, err := k.Open(s, a)
	if err != nil {
		return Sealed{}, err
	}
	defer zero(pt)
	return k.sealAs(k.active, a, pt)
}

// gcmSeal returns nonce || ciphertext.
//
// A fresh random nonce per call, and never a counter. Two messages under one
// AES-GCM key with the same nonce leak the XOR of their plaintexts and, worse,
// the authentication subkey, which turns confidentiality loss into forgery.
// Random 96-bit nonces are safe here because each data key encrypts one
// credential once.
func gcmSeal(key, plaintext, aad []byte) ([]byte, error) {
	g, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, nonceLen)
	if _, err := rand.Read(nonce); err != nil {
		return nil, err
	}
	return g.Seal(nonce, nonce, plaintext, aad), nil
}

func gcmOpen(key, blob, aad []byte) ([]byte, error) {
	g, err := newGCM(key)
	if err != nil {
		return nil, err
	}
	if len(blob) < nonceLen+g.Overhead() {
		return nil, errors.New("secrets: ciphertext is too short")
	}
	return g.Open(nil, blob[:nonceLen], blob[nonceLen:], aad)
}

func newGCM(key []byte) (cipher.AEAD, error) {
	b, err := aes.NewCipher(key)
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

// zero overwrites a buffer that held plaintext.
//
// Go's garbage collector can copy a value before this runs, so this is a
// reduction in exposure rather than a guarantee. It still shortens the window
// in which a heap dump or a core file contains an exchange secret, and it costs
// one loop.
func zero(b []byte) {
	for i := range b {
		b[i] = 0
	}
}
