package propr

import (
	"crypto/rand"
	"encoding/hex"
	"fmt"
	"math/big"
	"strings"
)

// Propr names every order by an intentId of our choosing, a ULID: 26
// characters of Crockford base 32 carrying 128 bits. Its own idempotency check
// is keyed on it. This terminal names every order by a client order id of 32
// hex characters, also 128 bits. So the one is the other spelled differently,
// and an order Propr reports can be matched back to the row it came from
// without a table of our own.
//
// Propr accepts any 128 bits here, not only a time ordered ULID: probed with
// random ids on 2026-11-30.

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"

var crockfordIndex = func() map[byte]int64 {
	m := make(map[byte]int64, len(crockford))
	for i := 0; i < len(crockford); i++ {
		m[crockford[i]] = int64(i)
	}
	return m
}()

// intentOf spells a client order id as an intentId. An id that is not 32 hex
// characters gets a fresh random intent instead, and the order is matched by
// Propr's own id from then on.
func intentOf(coid string) string {
	h := strings.TrimPrefix(strings.ToLower(coid), "0x")
	if len(h) != 32 {
		return newIntent()
	}
	n, ok := new(big.Int).SetString(h, 16)
	if !ok {
		return newIntent()
	}
	return encode(n)
}

// coidOf reads an intentId back into the client order id it was made from.
// Empty for anything that is not one.
func coidOf(intent string) string {
	if len(intent) != 26 {
		return ""
	}
	n := new(big.Int)
	for i := 0; i < len(intent); i++ {
		v, ok := crockfordIndex[intent[i]]
		if !ok {
			return ""
		}
		n.Lsh(n, 5)
		n.Or(n, big.NewInt(v))
	}
	if n.BitLen() > 128 {
		return ""
	}
	return fmt.Sprintf("%032x", n)
}

func encode(n *big.Int) string {
	out := make([]byte, 26)
	v := new(big.Int).Set(n)
	mask := big.NewInt(31)
	for i := 25; i >= 0; i-- {
		out[i] = crockford[new(big.Int).And(v, mask).Int64()]
		v.Rsh(v, 5)
	}
	return string(out)
}

// newIntent is 128 random bits, for an order or a group that names nothing
// of ours.
func newIntent() string {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		panic("propr: no randomness: " + err.Error())
	}
	return intentOf(hex.EncodeToString(b[:]))
}
