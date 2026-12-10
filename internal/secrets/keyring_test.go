package secrets

import (
	"bytes"
	"encoding/base64"
	"testing"
)

func rawKey(b byte) []byte {
	k := make([]byte, MasterKeyLen)
	for i := range k {
		k[i] = b
	}
	return k
}

func TestFromEnvReadsVersionOne(t *testing.T) {
	t.Setenv(EnvPrefix, base64.StdEncoding.EncodeToString(rawKey(1)))
	k, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if k.Active() != 1 {
		t.Fatalf("active = %d, want 1", k.Active())
	}
}

func TestFromEnvRequiresAKey(t *testing.T) {
	t.Setenv(EnvPrefix, "")
	if _, err := FromEnv(); err == nil {
		t.Fatal("started with no master key")
	}
}

// A short key must be refused, never stretched. Padding a weak value into the
// right shape yields a working system with a fraction of the intended entropy
// and nothing downstream can tell.
func TestFromEnvRejectsWrongLength(t *testing.T) {
	for _, n := range []int{1, 16, 31, 33, 64} {
		short := make([]byte, n)
		t.Setenv(EnvPrefix, base64.StdEncoding.EncodeToString(short))
		if _, err := FromEnv(); err == nil {
			t.Errorf("accepted a %d-byte master key", n)
		}
	}
}

func TestFromEnvRejectsNonBase64(t *testing.T) {
	t.Setenv(EnvPrefix, "this is not base64 !!!")
	if _, err := FromEnv(); err == nil {
		t.Fatal("accepted a non-base64 master key")
	}
}

// "openssl rand -base64 32" emits the standard alphabet; token generators tend
// to emit url-safe. Refusing either is a confusing startup failure with no
// security benefit.
func TestFromEnvAcceptsBothAlphabets(t *testing.T) {
	key := rawKey(0xF0) // contains bytes that encode to + and / in std
	for name, enc := range map[string]string{
		"std":    base64.StdEncoding.EncodeToString(key),
		"rawstd": base64.RawStdEncoding.EncodeToString(key),
		"rawurl": base64.RawURLEncoding.EncodeToString(key),
		"urlpad": base64.URLEncoding.EncodeToString(key),
	} {
		t.Run(name, func(t *testing.T) {
			t.Setenv(EnvPrefix, enc)
			k, err := FromEnv()
			if err != nil {
				t.Fatalf("%s rejected: %v", name, err)
			}
			got, err := k.Derive(1, "t", 32)
			if err != nil {
				t.Fatal(err)
			}
			want, _ := (&Keyring{active: 1, keys: map[int][]byte{1: key}}).Derive(1, "t", 32)
			if !bytes.Equal(got, want) {
				t.Fatalf("%s decoded to different key material", name)
			}
		})
	}
}

func TestActiveVersionSelection(t *testing.T) {
	t.Setenv(EnvPrefix, base64.StdEncoding.EncodeToString(rawKey(1)))
	t.Setenv(EnvPrefix+"_V2", base64.StdEncoding.EncodeToString(rawKey(2)))

	k, err := FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	// Highest by default, so adding a key makes it the writer without a second
	// variable to remember.
	if k.Active() != 2 {
		t.Fatalf("active = %d, want 2", k.Active())
	}
	// Both stay readable, which is what makes rotation possible without an outage.
	if !k.Has(1) || !k.Has(2) {
		t.Fatal("an older version stopped being readable")
	}

	t.Setenv(EnvActive, "1")
	k, err = FromEnv()
	if err != nil {
		t.Fatal(err)
	}
	if k.Active() != 1 {
		t.Fatalf("active = %d, want the pinned 1", k.Active())
	}
}

func TestActiveVersionMustExist(t *testing.T) {
	t.Setenv(EnvPrefix, base64.StdEncoding.EncodeToString(rawKey(1)))
	t.Setenv(EnvActive, "7")
	if _, err := FromEnv(); err == nil {
		t.Fatal("started with an active version that is not loaded")
	}
}

// The master is never an AES or HMAC key itself. Different purposes must get
// different material, or a nonce reuse in one would compromise the other.
func TestDeriveSeparatesPurposes(t *testing.T) {
	k, err := New(rawKey(9))
	if err != nil {
		t.Fatal(err)
	}
	a, err := k.Derive(1, "tbd/login-cookie/v1", 32)
	if err != nil {
		t.Fatal(err)
	}
	b, err := k.Derive(1, "tbd/cred-dek/v1", 32)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(a, b) {
		t.Fatal("two purposes derived the same key")
	}
	if bytes.Equal(a, rawKey(9)) {
		t.Fatal("a derived key is the master key itself")
	}

	again, err := k.Derive(1, "tbd/login-cookie/v1", 32)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(a, again) {
		t.Fatal("Derive is not deterministic; every restart would invalidate sessions")
	}
}

func TestDeriveUnknownVersion(t *testing.T) {
	k, err := New(rawKey(3))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := k.Derive(4, "x", 32); err == nil {
		t.Fatal("derived from a version that is not loaded")
	}
}

func TestNewRejectsWrongLength(t *testing.T) {
	if _, err := New([]byte("short")); err == nil {
		t.Fatal("accepted a short master key")
	}
}
