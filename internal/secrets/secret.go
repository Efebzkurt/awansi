package secrets

import (
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
)

// Secret is one exchange API credential in the clear.
//
// Every way of accidentally printing this is closed off deliberately, because
// "remember not to log the secret" is not a control that survives contact with
// a codebase. The methods below cover the four routes it could escape by:
//
//	fmt.Println(s)        -> String
//	fmt.Printf("%#v", s)  -> GoString
//	slog.Info("x", "c", s)-> LogValue
//	writeJSON(w, 200, s)  -> MarshalJSON, which fails
//
// MarshalJSON returning an error is the important one. The others degrade to
// "redacted", which is quiet and correct; a handler that tries to serialise a
// credential to the browser instead gets a 500 and a failing test, which is the
// only outcome that gets the mistake fixed rather than shipped.
type Secret struct {
	APIKey    string
	APISecret string
}

var errNoMarshal = errors.New("secrets: refusing to marshal an API credential")

func (Secret) String() string   { return "secrets.Secret(redacted)" }
func (Secret) GoString() string { return "secrets.Secret(redacted)" }

func (Secret) LogValue() slog.Value { return slog.StringValue("redacted") }

func (Secret) MarshalJSON() ([]byte, error) { return nil, errNoMarshal }

var (
	_ fmt.Stringer   = Secret{}
	_ fmt.GoStringer = Secret{}
	_ slog.LogValuer = Secret{}
	_ json.Marshaler = Secret{}
)

// Valid reports whether a credential is complete enough to try.
//
// Whitespace is the failure this catches. Keys are pasted from a web page and
// arrive with a trailing newline or a non-breaking space often enough that the
// venue's "invalid signature" would otherwise be the user's first clue.
func (s Secret) Valid() error {
	if strings.TrimSpace(s.APIKey) == "" {
		return errors.New("the API key is empty")
	}
	if strings.TrimSpace(s.APISecret) == "" {
		return errors.New("the API secret is empty")
	}
	if s.APIKey != strings.TrimSpace(s.APIKey) || s.APISecret != strings.TrimSpace(s.APISecret) {
		return errors.New("the API key or secret has leading or trailing whitespace")
	}
	return nil
}

// Trim returns the credential with surrounding whitespace removed.
func (s Secret) Trim() Secret {
	return Secret{
		APIKey:    strings.TrimSpace(s.APIKey),
		APISecret: strings.TrimSpace(s.APISecret),
	}
}

// Last4 is the only part of a key that is ever shown or stored in the clear.
// Enough to tell two keys apart in a list, useless to anyone who steals it.
func (s Secret) Last4() string {
	k := strings.TrimSpace(s.APIKey)
	if len(k) <= 4 {
		return ""
	}
	return k[len(k)-4:]
}

// wire is the JSON shape a credential is sealed as.
//
// A separate unexported type rather than reusing Secret, precisely because
// Secret refuses to marshal. That refusal is the point of Secret, so the one
// place that legitimately needs to serialise a credential does it explicitly
// here rather than by weakening the guard everywhere.
type wire struct {
	APIKey    string `json:"k"`
	APISecret string `json:"s"`
}

// Marshal renders a credential for sealing. The result is plaintext and must go
// straight into Keyring.Seal.
func (s Secret) Marshal() ([]byte, error) {
	return json.Marshal(wire{APIKey: s.APIKey, APISecret: s.APISecret})
}

// UnmarshalSecret reads a credential back out of a decrypted payload.
func UnmarshalSecret(b []byte) (Secret, error) {
	var w wire
	if err := json.Unmarshal(b, &w); err != nil {
		return Secret{}, fmt.Errorf("secrets: decoding a credential: %w", err)
	}
	return Secret{APIKey: w.APIKey, APISecret: w.APISecret}, nil
}

// SealSecret is the whole round trip: render, encrypt, and wipe the plaintext.
func (k *Keyring) SealSecret(a AAD, s Secret) (Sealed, error) {
	if err := s.Valid(); err != nil {
		return Sealed{}, err
	}
	pt, err := s.Marshal()
	if err != nil {
		return Sealed{}, err
	}
	defer zero(pt)
	return k.Seal(a, pt)
}

// OpenSecret decrypts a credential, or refuses if it does not belong here.
func (k *Keyring) OpenSecret(sealed Sealed, a AAD) (Secret, error) {
	pt, err := k.Open(sealed, a)
	if err != nil {
		return Secret{}, err
	}
	defer zero(pt)
	return UnmarshalSecret(pt)
}
