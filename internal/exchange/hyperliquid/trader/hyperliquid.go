package trader

import (
	"errors"
	"regexp"
	"strings"

	"github.com/efebzkurt/awansi/internal/secrets"
)

// A Hyperliquid credential is not a key and a secret. The account is a wallet
// address, and what signs for it is an agent: a second key the wallet approved
// to trade on its behalf, which the venue will never let withdraw. The stored
// Secret carries the two in the fields it already has, the address as the key
// and the agent's private key as the secret, so nothing about how a credential
// is sealed, stored or shown had to change.

var (
	hlAddressRe = regexp.MustCompile(`^0x[0-9a-fA-F]{40}$`)
	hlKeyRe     = regexp.MustCompile(`^(0x)?[0-9a-fA-F]{64}$`)
)

// HyperliquidAddress and HyperliquidKey read the two halves of a Hyperliquid
// credential, normalised: the address lower case, the key with its 0x.
//
// The shapes are checked here, before anything is signed, because each mistake
// has a sentence of its own. A key pasted where the address goes is sixty-four
// hex digits where forty were expected, and saying so beats "invalid
// signature" from a venue that recovered a stranger's address.
func HyperliquidAddress(sec secrets.Secret) (string, error) {
	a := strings.TrimSpace(sec.APIKey)
	switch {
	case a == "":
		return "", errors.New("the wallet address is empty")
	case hlKeyRe.MatchString(a) && !hlAddressRe.MatchString(a):
		return "", errors.New("that looks like a private key in the wallet address field. " +
			"The address is the one that starts 0x and is 42 characters long")
	case !hlAddressRe.MatchString(a):
		return "", errors.New("the wallet address should be 0x followed by 40 hex characters")
	}
	return strings.ToLower(a), nil
}

func HyperliquidKey(sec secrets.Secret) (string, error) {
	k := strings.TrimSpace(sec.APISecret)
	switch {
	case k == "":
		return "", errors.New("the API wallet private key is empty")
	case hlAddressRe.MatchString(k):
		return "", errors.New("that is an address, not a private key. Paste the API wallet's " +
			"private key, the 64 hex characters Hyperliquid shows once when the API wallet is created")
	case !hlKeyRe.MatchString(k):
		return "", errors.New("the API wallet private key should be 64 hex characters")
	}
	return "0x" + strings.ToLower(strings.TrimPrefix(strings.TrimPrefix(k, "0x"), "0X")), nil
}

// hyperliquidAPI points the client at another host. Empty in production; the
// tests set it to a fake that records what would have been signed and sent.
var hyperliquidAPI string
