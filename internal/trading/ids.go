package trading

import (
	"crypto/rand"
	"encoding/hex"
)

// newClientOrderID mints an idempotency key.
//
// Generated where the order originates, so a retry carries the same id and
// resolves to the same order rather than a second one. The browser mints its
// own for orders it starts; this is for the ones the server starts, like
// closing a position.
//
// Thirty-two lower case hex digits, sixteen random bytes, because that is the
// shape Hyperliquid carries: its client id is a 128-bit number written as 0x
// and thirty-two hex digits, and the venue client adds the prefix and takes it
// off again.
func newClientOrderID() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return hex.EncodeToString(b), nil
}
