package hyperliquid

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/big"
	"net/http"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/efebzkurt/awansi/internal/httpx"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/common/math"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
)

// Connecting a wallet, rather than pasting a key.
//
// The agent's private key is made here, on the server, and the browser never
// sees it: what it is given is the agent's address and the exact typed data
// for the wallet to sign. The wallet signs "this address may trade for me",
// the server checks the signature is the wallet's, sends the approval to
// Hyperliquid, and then holds the agent key the way it would hold a pasted
// one. The wallet's own key never leaves the wallet.

// AgentValidity is how long an approved agent is good for. Hyperliquid's
// default is ninety days and the most it allows is a hundred and eighty; an
// hour off that, so a clock a little ahead of the venue's is not refused.
const AgentValidity = 180*24*time.Hour - time.Hour

// defaultAgentName is what this terminal's agents are called on the account,
// so the person can find it in Hyperliquid's own list of API wallets.
const defaultAgentName = "Awansi"

// agentName is this deployment's name for its agents. Set once at startup.
//
// Hyperliquid keeps one agent per name on an account, and approving another
// under the same name revokes the first. Two deployments that shared a name
// took each other's key away, so a terminal on a laptop names its own.
var agentName atomic.Value

// SetAgentName names this deployment's agents. Empty is production's name.
func SetAgentName(name string) {
	agentName.Store(strings.TrimSpace(name))
}

// AgentName is the name this deployment's agents are approved under.
func AgentName() string {
	if v, _ := agentName.Load().(string); v != "" {
		return v
	}
	return defaultAgentName
}

// Agent is a minted agent waiting for its wallet's approval.
type Agent struct {
	Key        *ecdsa.PrivateKey
	Address    string
	Name       string // with the validity Hyperliquid reads out of it
	ValidUntil int64
	Nonce      int64
}

// KeyHex is the agent's private key as the trading side holds one.
func (a Agent) KeyHex() string { return "0x" + hex.EncodeToString(crypto.FromECDSA(a.Key)) }

// NewAgent mints an agent valid from now.
func NewAgent(now time.Time) (Agent, error) {
	k, err := crypto.GenerateKey()
	if err != nil {
		return Agent{}, err
	}
	until := now.Add(AgentValidity).UnixMilli()
	return Agent{
		Key:     k,
		Address: strings.ToLower(crypto.PubkeyToAddress(k.PublicKey).Hex()),
		// Hyperliquid's convention: the expiry rides in the name, and the
		// venue lists the agent under the part before it.
		Name:       fmt.Sprintf("%s valid_until %d", AgentName(), until),
		ValidUntil: until,
		Nonce:      now.UnixMilli(),
	}, nil
}

// approveAgentTypes is the message Hyperliquid has a wallet sign to approve an
// agent, in its SDK's own field order. The order is part of the hash.
var approveAgentTypes = apitypes.Types{
	"EIP712Domain": {
		{Name: "name", Type: "string"},
		{Name: "version", Type: "string"},
		{Name: "chainId", Type: "uint256"},
		{Name: "verifyingContract", Type: "address"},
	},
	"HyperliquidTransaction:ApproveAgent": {
		{Name: "hyperliquidChain", Type: "string"},
		{Name: "agentAddress", Type: "address"},
		{Name: "agentName", Type: "string"},
		{Name: "nonce", Type: "uint64"},
	},
}

// ApprovalTypedData is what the wallet is asked to sign.
//
// chainID is the wallet's own current chain. Hyperliquid accepts the signature
// on any chain and says which in signatureChainId, and a wallet refuses to sign
// typed data naming a chain it is not on, so the chain is the wallet's rather
// than one this side chooses.
func (a Agent) ApprovalTypedData(chainID int64) apitypes.TypedData {
	return apitypes.TypedData{
		Types:       approveAgentTypes,
		PrimaryType: "HyperliquidTransaction:ApproveAgent",
		Domain: apitypes.TypedDataDomain{
			Name: "HyperliquidSignTransaction", Version: "1",
			ChainId:           (*math.HexOrDecimal256)(big.NewInt(chainID)),
			VerifyingContract: "0x0000000000000000000000000000000000000000",
		},
		Message: apitypes.TypedDataMessage{
			"hyperliquidChain": "Mainnet",
			"agentAddress":     a.Address,
			"agentName":        a.Name,
			"nonce":            strconv.FormatInt(a.Nonce, 10),
		},
	}
}

// SignerOf is the address that produced sig over the approval. A wallet that
// signed something else, or a signature mangled on the way, recovers to some
// other address, which is how a mismatch is caught before the venue is asked.
func (a Agent) SignerOf(chainID int64, sig string) (string, error) {
	return signerOf(a.ApprovalTypedData(chainID), sig)
}

// signerOf is the address that produced sig over typed data.
func signerOf(td apitypes.TypedData, sig string) (string, error) {
	raw, err := hexutil.Decode(strings.TrimSpace(sig))
	if err != nil || len(raw) != 65 {
		return "", errors.New("The signature is not valid. Please sign again.")
	}
	hash, _, err := apitypes.TypedDataAndHash(td)
	if err != nil {
		return "", err
	}
	r := append([]byte(nil), raw...)
	if r[64] >= 27 {
		r[64] -= 27
	}
	pub, err := crypto.SigToPub(hash, r)
	if err != nil {
		return "", errors.New("The signature could not be read. Please sign again.")
	}
	return strings.ToLower(crypto.PubkeyToAddress(*pub).Hex()), nil
}

// splitSignature is a wallet's 65 bytes as Hyperliquid's r, s and v.
func splitSignature(sig string) (map[string]any, error) {
	raw, err := hexutil.Decode(strings.TrimSpace(sig))
	if err != nil || len(raw) != 65 {
		return nil, errors.New("The signature is not valid. Please sign again.")
	}
	v := int(raw[64])
	if v < 27 {
		v += 27
	}
	return map[string]any{
		"r": "0x" + hex.EncodeToString(raw[:32]),
		"s": "0x" + hex.EncodeToString(raw[32:64]),
		"v": v,
	}, nil
}

// approvalRequest is the /exchange body that approves the agent.
func (a Agent) approvalRequest(chainID int64, sig string) (map[string]any, error) {
	split, err := splitSignature(sig)
	if err != nil {
		return nil, err
	}
	return map[string]any{
		"action": map[string]any{
			"type":             "approveAgent",
			"signatureChainId": "0x" + strconv.FormatInt(chainID, 16),
			"hyperliquidChain": "Mainnet",
			"agentAddress":     a.Address,
			"agentName":        a.Name,
			"nonce":            a.Nonce,
		},
		"nonce":     a.Nonce,
		"signature": split,
	}, nil
}

// Approve sends the wallet's approval of this agent to Hyperliquid.
//
// The approval is the wallet's act, not this server's: it carries the wallet's
// signature and nothing of ours, and the venue refuses it if the signature is
// not the wallet's. What this does is deliver it.
func (m *Market) Approve(ctx context.Context, a Agent, chainID int64, sig string) error {
	body, err := a.approvalRequest(chainID, sig)
	if err != nil {
		return err
	}
	if err := m.sendSigned(ctx, body); err != nil {
		return fmt.Errorf("Hyperliquid did not approve the API wallet: %w", err)
	}
	return nil
}

// sendSigned posts an action a wallet has signed, and turns anything but "ok"
// into the venue's own words.
func (m *Market) sendSigned(ctx context.Context, body map[string]any) error {
	raw, err := json.Marshal(body)
	if err != nil {
		return err
	}
	if err := Budget.Take(ctx, 1); err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, m.base+"/exchange", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	var resp struct {
		Status   string          `json:"status"`
		Response json.RawMessage `json:"response"`
	}
	if err := httpx.DoJSON(m.http, req, &resp, "hyperliquid"); err != nil {
		return err
	}
	if resp.Status != "ok" {
		var said string
		if json.Unmarshal(resp.Response, &said) != nil || said == "" {
			said = string(resp.Response)
		}
		return errors.New(said)
	}
	return nil
}

// Address normalises a wallet address, or says why it is not one.
func Address(s string) (string, error) {
	s = strings.TrimSpace(s)
	if !common.IsHexAddress(s) || !strings.HasPrefix(strings.ToLower(s), "0x") {
		return "", errors.New("This is not a valid wallet address.")
	}
	return strings.ToLower(s), nil
}
