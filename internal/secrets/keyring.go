// Package secrets holds the master keys everything confidential is derived
// from, and the envelope encryption that protects users' exchange credentials.
//
// The master key lives in an environment variable. That is a deliberate
// trade-off rather than an oversight: it puts the key in the systemd unit or
// container spec and in /proc/<pid>/environ, which is weaker than a KMS that
// never hands the unwrapping key to this process. In exchange there is nothing
// to configure, no cloud to be tied to, and no credentials needed before the
// daemon can start locally. Two consequences follow and both must be documented
// rather than discovered:
//
//   - The unit file holding it should be mode 0600, and no endpoint may ever
//     dump the environment.
//   - If the key is lost, every stored credential is unrecoverable and every
//     user must paste their exchange keys again. That is a promise this service
//     makes, not a surprise it springs.
package secrets

import (
	"crypto/hkdf"
	"crypto/sha256"
	"encoding/base64"
	"fmt"
	"os"
	"sort"
	"strconv"
	"strings"
)

// MasterKeyLen is the required length of every master key, in bytes.
const MasterKeyLen = 32

// EnvPrefix names the master key variables. AWANSI_MASTER_KEY is version 1;
// AWANSI_MASTER_KEY_V2, _V3 and so on are later versions, and AWANSI_MASTER_KEY_ACTIVE
// names the version new rows are written under.
const (
	EnvPrefix = "AWANSI_MASTER_KEY"
	EnvActive = "AWANSI_MASTER_KEY_ACTIVE"
)

// Keyring is every master key this process knows, indexed by version.
//
// More than one, because rotation has to be possible without a maintenance
// window: old rows stay readable under the version they were sealed with while
// new rows are written under the active one, and a background re-wrap moves
// them over. A single key would make rotation an outage.
type Keyring struct {
	active int
	keys   map[int][]byte
}

// FromEnv reads the master keys, and refuses anything it cannot fully trust.
//
// A short key is rejected rather than stretched. Padding or hashing a weak
// value into the right shape would produce a working system with a fraction of
// the intended entropy, and nothing downstream could tell the difference.
func FromEnv() (*Keyring, error) {
	keys := make(map[int][]byte)

	for _, kv := range os.Environ() {
		name, value, ok := strings.Cut(kv, "=")
		if !ok || value == "" || !strings.HasPrefix(name, EnvPrefix) {
			continue
		}
		var version int
		switch suffix := strings.TrimPrefix(name, EnvPrefix); suffix {
		case "":
			version = 1
		default:
			if name == EnvActive {
				continue
			}
			// _V2, _V3, ...
			n, err := strconv.Atoi(strings.TrimPrefix(suffix, "_V"))
			if err != nil || n < 1 {
				continue
			}
			version = n
		}

		raw, err := decodeKey(value)
		if err != nil {
			return nil, fmt.Errorf("secrets: %s: %w", name, err)
		}
		keys[version] = raw
	}

	if len(keys) == 0 {
		return nil, fmt.Errorf("secrets: %s is not set; generate one with "+
			`"openssl rand -base64 32"`, EnvPrefix)
	}

	active := highest(keys)
	if s := os.Getenv(EnvActive); s != "" {
		n, err := strconv.Atoi(s)
		if err != nil {
			return nil, fmt.Errorf("secrets: %s must be a version number, got %q", EnvActive, s)
		}
		if _, ok := keys[n]; !ok {
			return nil, fmt.Errorf("secrets: %s names version %d, which is not set", EnvActive, n)
		}
		active = n
	}
	return &Keyring{active: active, keys: keys}, nil
}

// New builds a keyring from one raw key. For tests.
func New(master []byte) (*Keyring, error) {
	if len(master) != MasterKeyLen {
		return nil, fmt.Errorf("secrets: master key must be %d bytes, got %d", MasterKeyLen, len(master))
	}
	k := make([]byte, MasterKeyLen)
	copy(k, master)
	return &Keyring{active: 1, keys: map[int][]byte{1: k}}, nil
}

func decodeKey(v string) ([]byte, error) {
	v = strings.TrimSpace(v)
	var raw []byte
	var err error
	// Accept both alphabets: "openssl rand -base64 32" produces standard, and
	// url-safe is what anything generating a token tends to emit. Refusing one
	// of them is a confusing startup failure with no security benefit.
	if strings.ContainsAny(v, "-_") {
		raw, err = base64.RawURLEncoding.DecodeString(strings.TrimRight(v, "="))
	} else {
		raw, err = base64.StdEncoding.DecodeString(v)
		if err != nil {
			raw, err = base64.RawStdEncoding.DecodeString(v)
		}
	}
	if err != nil {
		return nil, fmt.Errorf("not valid base64: %w", err)
	}
	if len(raw) != MasterKeyLen {
		return nil, fmt.Errorf("must decode to %d bytes, got %d", MasterKeyLen, len(raw))
	}
	return raw, nil
}

func highest(keys map[int][]byte) int {
	vs := make([]int, 0, len(keys))
	for v := range keys {
		vs = append(vs, v)
	}
	sort.Ints(vs)
	return vs[len(vs)-1]
}

// Active is the version new material is sealed under.
func (k *Keyring) Active() int { return k.active }

// Has reports whether a version is loaded.
func (k *Keyring) Has(version int) bool { _, ok := k.keys[version]; return ok }

// Derive produces a purpose-specific subkey.
//
// The master key is never used as an AES or HMAC key directly. Every consumer
// takes its own subkey under a distinct info string, so a weakness or a nonce
// reuse in one purpose cannot touch another, and so the same master can protect
// session cookies and exchange secrets without those two sharing a key.
func (k *Keyring) Derive(version int, info string, n int) ([]byte, error) {
	master, ok := k.keys[version]
	if !ok {
		return nil, fmt.Errorf("secrets: master key version %d is not loaded", version)
	}
	if info == "" {
		return nil, fmt.Errorf("secrets: derive needs a purpose string")
	}
	// No salt: the master is already a uniformly random 32 bytes, which is the
	// case RFC 5869 says Extract is unnecessary for. The info string is what
	// separates purposes.
	return hkdf.Expand(sha256.New, master, info, n)
}

// DeriveSalted is Derive with a per-row salt mixed in.
//
// Derive is enough where the info string alone separates purposes, there is
// one login-cookie key and it never changes. A credential row is different:
// every row gets its own key-encryption key, so each needs distinct material
// from the same master, and the salt is what provides it. Extract is used here
// rather than Expand alone because that is what a salt is for.
func (k *Keyring) DeriveSalted(version int, salt []byte, info string, n int) ([]byte, error) {
	master, ok := k.keys[version]
	if !ok {
		return nil, fmt.Errorf("secrets: master key version %d is not loaded", version)
	}
	if info == "" {
		return nil, fmt.Errorf("secrets: derive needs a purpose string")
	}
	if len(salt) == 0 {
		return nil, fmt.Errorf("secrets: salted derive needs a salt")
	}
	return hkdf.Key(sha256.New, master, salt, info, n)
}

// MustDerive is Derive for a purpose that must exist at startup.
func (k *Keyring) MustDerive(info string, n int) []byte {
	out, err := k.Derive(k.active, info, n)
	if err != nil {
		panic("secrets: " + err.Error())
	}
	return out
}
