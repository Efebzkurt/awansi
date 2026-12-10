package secrets

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"testing"

	"github.com/google/uuid"
)

func testRing(t *testing.T) *Keyring {
	t.Helper()
	k, err := New(rawKey(0x5A))
	if err != nil {
		t.Fatal(err)
	}
	return k
}

func testAAD() AAD {
	return AAD{UserID: uuid.MustParse("11111111-1111-1111-1111-111111111111"),
		CredID: uuid.MustParse("22222222-2222-2222-2222-222222222222"),
		Venue:  "hyperliquid"}
}

func TestSealOpenRoundTrip(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	want := []byte(`{"k":"key","s":"secret"}`)

	sealed, err := k.Seal(a, want)
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Contains(sealed.Ciphertext, []byte("secret")) {
		t.Fatal("the plaintext is visible in the ciphertext")
	}
	if len(sealed.Salt) != saltLen || len(sealed.WrappedDEK) == 0 {
		t.Fatalf("malformed sealed value: %+v", sealed)
	}

	got, err := k.Open(sealed, a)
	if err != nil {
		t.Fatal(err)
	}
	if !bytes.Equal(got, want) {
		t.Fatalf("round trip = %q, want %q", got, want)
	}
}

// The requirement, stated as a test: a stolen row moved onto another account
// must not decrypt. This is what makes the design "isolated per user" rather
// than merely "encrypted at rest", the master key alone is not enough.
func TestOpenRefusesAnotherUser(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	sealed, err := k.SealSecret(a, Secret{APIKey: "AK", APISecret: "SK"})
	if err != nil {
		t.Fatal(err)
	}

	thief := a
	thief.UserID = uuid.MustParse("33333333-3333-3333-3333-333333333333")

	got, err := k.Open(sealed, thief)
	if !errors.Is(err, ErrWrongContext) {
		t.Fatalf("err = %v, want ErrWrongContext", err)
	}
	if got != nil {
		t.Fatal("plaintext was returned to the wrong user")
	}
}

// The same argument for the other two bound fields. Relabelling a row to
// another venue, or swapping it with a different credential of the same user,
// must fail closed rather than decrypt into the wrong place.
func TestOpenRefusesChangedContext(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	sealed, err := k.Seal(a, []byte("payload"))
	if err != nil {
		t.Fatal(err)
	}

	for name, mutate := range map[string]func(AAD) AAD{
		"venue": func(x AAD) AAD { x.Venue = "other"; return x },
		"credential id": func(x AAD) AAD {
			x.CredID = uuid.MustParse("44444444-4444-4444-4444-444444444444")
			return x
		},
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := k.Open(sealed, mutate(a)); !errors.Is(err, ErrWrongContext) {
				t.Fatalf("a changed %s decrypted: %v", name, err)
			}
		})
	}
}

func TestOpenRefusesTamperedCiphertext(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	sealed, err := k.Seal(a, []byte("payload"))
	if err != nil {
		t.Fatal(err)
	}

	for name, break_ := range map[string]func(Sealed) Sealed{
		"ciphertext": func(s Sealed) Sealed {
			c := append([]byte(nil), s.Ciphertext...)
			c[len(c)-1] ^= 0xFF
			s.Ciphertext = c
			return s
		},
		"wrapped key": func(s Sealed) Sealed {
			w := append([]byte(nil), s.WrappedDEK...)
			w[len(w)-1] ^= 0xFF
			s.WrappedDEK = w
			return s
		},
		"salt": func(s Sealed) Sealed {
			sa := append([]byte(nil), s.Salt...)
			sa[0] ^= 0xFF
			s.Salt = sa
			return s
		},
		"truncated": func(s Sealed) Sealed { s.Ciphertext = s.Ciphertext[:3]; return s },
	} {
		t.Run(name, func(t *testing.T) {
			if _, err := k.Open(break_(sealed), a); err == nil {
				t.Fatalf("a tampered %s decrypted", name)
			}
		})
	}
}

// Two rows of the same credential must not share key material, or a weakness
// in one would be a weakness in every row sealed under that master.
func TestSealUsesAFreshKeyEachTime(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	one, err := k.Seal(a, []byte("same"))
	if err != nil {
		t.Fatal(err)
	}
	two, err := k.Seal(a, []byte("same"))
	if err != nil {
		t.Fatal(err)
	}
	if bytes.Equal(one.Salt, two.Salt) {
		t.Error("the salt repeated")
	}
	if bytes.Equal(one.WrappedDEK, two.WrappedDEK) {
		t.Error("the wrapped data key repeated")
	}
	// Identical plaintext must not produce identical ciphertext, or the store
	// leaks which users pasted the same key.
	if bytes.Equal(one.Ciphertext, two.Ciphertext) {
		t.Error("identical plaintext produced identical ciphertext")
	}
}

func TestSealRequiresFullContext(t *testing.T) {
	k := testRing(t)
	for name, a := range map[string]AAD{
		"no user":   {CredID: uuid.New(), Venue: "hyperliquid"},
		"no cred":   {UserID: uuid.New(), Venue: "hyperliquid"},
		"no venue":  {UserID: uuid.New(), CredID: uuid.New()},
		"all empty": {},
	} {
		if _, err := k.Seal(a, []byte("x")); err == nil {
			t.Errorf("sealed with %s", name)
		}
	}
}

// A separator-joined AAD would let ("ab","c") and ("a","bc") authenticate each
// other's ciphertext. Length prefixing is what prevents it.
func TestAADIsUnambiguous(t *testing.T) {
	a := AAD{UserID: uuid.New(), CredID: uuid.New(), Venue: "bin|ance"}
	b := AAD{UserID: a.UserID, CredID: a.CredID, Venue: "bin"}
	if bytes.Equal(a.bytes(aadDataTag, 1, ""), b.bytes(aadDataTag, 1, "")) {
		t.Fatal("two different venues encoded to the same AAD")
	}
	// The two domain tags must never collide either, or a wrapped key could be
	// substituted for a payload.
	if bytes.Equal(a.bytes(aadWrapTag, 1, ""), a.bytes(aadDataTag, 1, "")) {
		t.Fatal("the wrap and data AADs are identical")
	}
}

func TestRotationKeepsOldRowsReadable(t *testing.T) {
	old, err := New(rawKey(1))
	if err != nil {
		t.Fatal(err)
	}
	a := testAAD()
	sealed, err := old.SealSecret(a, Secret{APIKey: "AK", APISecret: "SK"})
	if err != nil {
		t.Fatal(err)
	}

	// A second version arrives and becomes the writer.
	both := &Keyring{active: 2, keys: map[int][]byte{1: rawKey(1), 2: rawKey(2)}}

	// The old row still opens, which is what makes rotation possible without an
	// outage.
	got, err := both.OpenSecret(sealed, a)
	if err != nil {
		t.Fatalf("an old row stopped opening after rotation: %v", err)
	}
	if got.APIKey != "AK" {
		t.Fatalf("APIKey = %q", got.APIKey)
	}

	rewrapped, err := both.Rewrap(sealed, a)
	if err != nil {
		t.Fatal(err)
	}
	if rewrapped.Version != 2 {
		t.Fatalf("rewrapped version = %d, want 2", rewrapped.Version)
	}
	again, err := both.OpenSecret(rewrapped, a)
	if err != nil || again.APISecret != "SK" {
		t.Fatalf("rewrapped row did not open: %v", err)
	}

	// And once rewrapped it must survive the old key being retired.
	onlyNew := &Keyring{active: 2, keys: map[int][]byte{2: rawKey(2)}}
	if _, err := onlyNew.OpenSecret(rewrapped, a); err != nil {
		t.Fatalf("a rewrapped row needs the retired key: %v", err)
	}
	// The un-rewrapped one must fail loudly, naming the version it needs,
	// rather than looking like corruption.
	_, err = onlyNew.OpenSecret(sealed, a)
	if err == nil {
		t.Fatal("a row sealed under a retired key opened")
	}
	if !strings.Contains(err.Error(), "version 1") {
		t.Fatalf("err = %v, want it to name the missing version", err)
	}
}

func TestSecretRoundTrip(t *testing.T) {
	k := testRing(t)
	a := testAAD()
	want := Secret{APIKey: "AK123456", APISecret: "SK"}

	sealed, err := k.SealSecret(a, want)
	if err != nil {
		t.Fatal(err)
	}
	got, err := k.OpenSecret(sealed, a)
	if err != nil {
		t.Fatal(err)
	}
	if got != want {
		t.Fatalf("round trip = %+v", got)
	}
	if got.Last4() != "3456" {
		t.Errorf("Last4 = %q, want 3456", got.Last4())
	}
}

// Four ways a credential could reach a log or a response body, all closed.
func TestSecretCannotBePrinted(t *testing.T) {
	s := Secret{APIKey: "AKIA-VERY-SECRET", APISecret: "sh-h-h"}

	for _, got := range []string{
		fmt.Sprint(s),
		fmt.Sprintf("%v", s),
		fmt.Sprintf("%+v", s),
		fmt.Sprintf("%s", s),
		fmt.Sprintf("%#v", s),
		fmt.Sprintf("%v", struct{ C Secret }{s}),
	} {
		if strings.Contains(got, "SECRET") || strings.Contains(got, "sh-h-h") {
			t.Errorf("a credential printed as %q", got)
		}
	}

	if v := s.LogValue().String(); strings.Contains(v, "sh-h-h") {
		t.Errorf("slog rendered the secret: %q", v)
	}

	// The strong one: serialising to a response body must fail, not redact.
	if _, err := json.Marshal(s); err == nil {
		t.Fatal("a credential marshalled to JSON")
	}
	if _, err := json.Marshal(struct{ C Secret }{s}); err == nil {
		t.Fatal("a credential nested in a response marshalled to JSON")
	}
	var _ slog.LogValuer = s
}

func TestSecretValid(t *testing.T) {
	for name, s := range map[string]Secret{
		"no key":            {APISecret: "s"},
		"no secret":         {APIKey: "k"},
		"trailing newline":  {APIKey: "k\n", APISecret: "s"},
		"leading space":     {APIKey: " k", APISecret: "s"},
		"secret whitespace": {APIKey: "k", APISecret: "s "},
	} {
		if err := s.Valid(); err == nil {
			t.Errorf("%s was accepted", name)
		}
	}
	if err := (Secret{APIKey: "k", APISecret: "s"}).Valid(); err != nil {
		t.Errorf("a good credential was refused: %v", err)
	}
	// Trim is what the handler applies before validating, so a pasted key with
	// a stray newline is fixed rather than rejected.
	if err := (Secret{APIKey: " k\n", APISecret: "s\t"}).Trim().Valid(); err != nil {
		t.Errorf("Trim did not rescue a pasted credential: %v", err)
	}
}
