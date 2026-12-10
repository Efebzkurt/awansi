package hyperliquid

import (
	"bytes"
	"crypto/ecdsa"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"math/big"
	"strings"
	"sync"
	"time"

	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/common/math"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
	"github.com/vmihailenco/msgpack/v5"
)

// Signing an action, the way Hyperliquid checks it.
//
// Orders, cancels, modifies and the per-market settings are "L1 actions",
// signed by the agent key rather than by the wallet. The action is packed as
// msgpack, the nonce and a vault flag are appended, and the keccak of that is
// signed as EIP-712 typed data: an "Agent" whose connectionId is the hash, on
// chain 1337. The venue repeats the same steps on what it receives and
// recovers an address from the signature. A single byte out, a key in the
// wrong order or an integer packed wider than it needs, recovers some other
// address, and the venue answers that the API wallet does not exist.
//
// So the order of every field below is the venue's and is not to be changed.
// msgpack keeps a struct's fields in declaration order, which is what makes a
// struct the right shape for this and a map the wrong one.

// OrderWire is one order as an action carries it.
type OrderWire struct {
	Asset      int           `json:"a" msgpack:"a"`
	IsBuy      bool          `json:"b" msgpack:"b"`
	Price      string        `json:"p" msgpack:"p"`
	Size       string        `json:"s" msgpack:"s"`
	ReduceOnly bool          `json:"r" msgpack:"r"`
	Type       OrderTypeWire `json:"t" msgpack:"t"`
	// Cloid is the client order id, 0x and thirty-two hex digits. Optional.
	Cloid string `json:"c,omitempty" msgpack:"c,omitempty"`
}

// OrderTypeWire is a resting limit or a trigger, exactly one of the two.
type OrderTypeWire struct {
	Limit   *LimitWire   `json:"limit,omitempty" msgpack:"limit,omitempty"`
	Trigger *TriggerWire `json:"trigger,omitempty" msgpack:"trigger,omitempty"`
}

// LimitWire is a limit's time in force: "Gtc", "Ioc" or "Alo".
type LimitWire struct {
	Tif string `json:"tif" msgpack:"tif"`
}

// TriggerWire is an order that waits for the mark. Tpsl is "tp" or "sl".
type TriggerWire struct {
	IsMarket  bool   `json:"isMarket" msgpack:"isMarket"`
	TriggerPx string `json:"triggerPx" msgpack:"triggerPx"`
	Tpsl      string `json:"tpsl" msgpack:"tpsl"`
}

// OrderAction places orders. Grouping is "na", "normalTpsl" or "positionTpsl".
type OrderAction struct {
	Type     string      `json:"type" msgpack:"type"`
	Orders   []OrderWire `json:"orders" msgpack:"orders"`
	Grouping string      `json:"grouping" msgpack:"grouping"`
}

// CancelWire is one order to cancel, by the venue's id.
type CancelWire struct {
	Asset int `json:"a" msgpack:"a"`
	Oid   int `json:"o" msgpack:"o"`
}

// CancelAction cancels orders by the venue's ids.
type CancelAction struct {
	Type    string       `json:"type" msgpack:"type"`
	Cancels []CancelWire `json:"cancels" msgpack:"cancels"`
}

// CancelByCloidWire is one order to cancel, by its client id.
type CancelByCloidWire struct {
	Asset int    `json:"asset" msgpack:"asset"`
	Cloid string `json:"cloid" msgpack:"cloid"`
}

// CancelByCloidAction cancels orders by their client ids.
type CancelByCloidAction struct {
	Type    string              `json:"type" msgpack:"type"`
	Cancels []CancelByCloidWire `json:"cancels" msgpack:"cancels"`
}

// ModifyWire replaces one resting order with the order given, keeping its id.
type ModifyWire struct {
	Oid   int       `json:"oid" msgpack:"oid"`
	Order OrderWire `json:"order" msgpack:"order"`
}

// BatchModifyAction modifies resting orders.
type BatchModifyAction struct {
	Type     string       `json:"type" msgpack:"type"`
	Modifies []ModifyWire `json:"modifies" msgpack:"modifies"`
}

// UpdateLeverageAction sets one market's leverage, and with it cross or
// isolated margin.
type UpdateLeverageAction struct {
	Type     string `json:"type" msgpack:"type"`
	Asset    int    `json:"asset" msgpack:"asset"`
	IsCross  bool   `json:"isCross" msgpack:"isCross"`
	Leverage int    `json:"leverage" msgpack:"leverage"`
}

// UpdateIsolatedMarginAction moves margin into (positive) or out of an
// isolated position, in millionths of a USDC.
type UpdateIsolatedMarginAction struct {
	Type  string `json:"type" msgpack:"type"`
	Asset int    `json:"asset" msgpack:"asset"`
	IsBuy bool   `json:"isBuy" msgpack:"isBuy"`
	Ntli  int    `json:"ntli" msgpack:"ntli"`
}

// Signature is r, s and v as the venue reads them.
type Signature struct {
	R string `json:"r"`
	S string `json:"s"`
	V int    `json:"v"`
}

// ActionHash is the keccak of an action packed the venue's way, with its nonce
// and no vault.
func ActionHash(action any, nonce int64) ([]byte, error) {
	var buf bytes.Buffer
	enc := msgpack.NewEncoder(&buf)
	if err := enc.Encode(action); err != nil {
		return nil, fmt.Errorf("hyperliquid: packing the action: %w", err)
	}
	var n [8]byte
	binary.BigEndian.PutUint64(n[:], uint64(nonce))
	buf.Write(n[:])
	// No vault: this terminal trades the account itself, never a vault or a
	// subaccount on its behalf.
	buf.WriteByte(0)
	return crypto.Keccak256(buf.Bytes()), nil
}

// agentTypes is the typed data an L1 action is signed as.
var agentTypes = apitypes.Types{
	"EIP712Domain": {
		{Name: "name", Type: "string"},
		{Name: "version", Type: "string"},
		{Name: "chainId", Type: "uint256"},
		{Name: "verifyingContract", Type: "address"},
	},
	"Agent": {
		{Name: "source", Type: "string"},
		{Name: "connectionId", Type: "bytes32"},
	},
}

// SignAction signs an L1 action with an agent key. mainnet is false on the
// testnet, which the venue tells apart by the agent's source.
func SignAction(key *ecdsa.PrivateKey, action any, nonce int64, mainnet bool) (Signature, error) {
	hash, err := ActionHash(action, nonce)
	if err != nil {
		return Signature{}, err
	}
	source := "a"
	if !mainnet {
		source = "b"
	}
	td := apitypes.TypedData{
		Types:       agentTypes,
		PrimaryType: "Agent",
		Domain: apitypes.TypedDataDomain{
			Name: "Exchange", Version: "1",
			ChainId:           (*math.HexOrDecimal256)(big.NewInt(1337)),
			VerifyingContract: "0x0000000000000000000000000000000000000000",
		},
		Message: apitypes.TypedDataMessage{
			"source":       source,
			"connectionId": hexutil.Bytes(hash),
		},
	}
	digest, _, err := apitypes.TypedDataAndHash(td)
	if err != nil {
		return Signature{}, err
	}
	sig, err := crypto.Sign(digest, key)
	if err != nil {
		return Signature{}, err
	}
	return Signature{
		R: "0x" + hex.EncodeToString(sig[:32]),
		S: "0x" + hex.EncodeToString(sig[32:64]),
		V: int(sig[64]) + 27,
	}, nil
}

// AgentKey reads an agent's private key, 0x and sixty-four hex digits.
func AgentKey(hexKey string) (*ecdsa.PrivateKey, error) {
	k := strings.TrimPrefix(strings.TrimPrefix(strings.TrimSpace(hexKey), "0x"), "0X")
	key, err := crypto.HexToECDSA(k)
	if err != nil {
		return nil, errors.New("the API wallet private key could not be read")
	}
	return key, nil
}

// KeyAddress is the address a key signs as, lower case.
func KeyAddress(key *ecdsa.PrivateKey) string {
	return strings.ToLower(crypto.PubkeyToAddress(key.PublicKey).Hex())
}

// Nonces hands out the nonce for each signed action from one key.
//
// Hyperliquid takes the millisecond as the nonce and refuses a second action
// from the same signer with one already used, and a terminal that places an
// entry and its stop in the same breath can send two in one millisecond. So
// each is the clock or one past the last issued, whichever is later. Unique
// is what the venue asks for; in order is not, so sending happens after,
// outside the lock.
type Nonces struct {
	mu   sync.Mutex
	last int64
}

// Next is the nonce for the next action.
func (n *Nonces) Next() int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	now := time.Now().UnixMilli()
	if now <= n.last {
		now = n.last + 1
	}
	n.last = now
	return now
}
