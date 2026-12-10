package hyperliquid

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
)

// walletSign is a wallet signing typed data the way eth_signTypedData_v4 does:
// the EIP-712 hash, signed, with v as 27 or 28.
func walletSign(t *testing.T, td apitypes.TypedData) (sig, addr string) {
	t.Helper()
	k, err := crypto.GenerateKey()
	if err != nil {
		t.Fatal(err)
	}
	hash, _, err := apitypes.TypedDataAndHash(td)
	if err != nil {
		t.Fatal(err)
	}
	raw, err := crypto.Sign(hash, k)
	if err != nil {
		t.Fatal(err)
	}
	raw[64] += 27
	return hexutil.Encode(raw), strings.ToLower(crypto.PubkeyToAddress(k.PublicKey).Hex())
}

// A minted agent is a real key whose address is the one the wallet is asked
// to approve, named with its expiry the way Hyperliquid reads one.
func TestNewAgent(t *testing.T) {
	now := time.UnixMilli(1_790_000_000_000)
	a, err := NewAgent(now)
	if err != nil {
		t.Fatal(err)
	}
	k, err := crypto.HexToECDSA(strings.TrimPrefix(a.KeyHex(), "0x"))
	if err != nil {
		t.Fatal(err)
	}
	if got := strings.ToLower(crypto.PubkeyToAddress(k.PublicKey).Hex()); got != a.Address {
		t.Errorf("the key signs as %s, the wallet is asked to approve %s", got, a.Address)
	}
	if a.ValidUntil != now.Add(AgentValidity).UnixMilli() || a.Name != "Awansi valid_until "+jsonInt(a.ValidUntil) {
		t.Errorf("agent %q until %d", a.Name, a.ValidUntil)
	}
	if AgentValidity > 180*24*time.Hour {
		t.Error("validity past Hyperliquid's ceiling of 180 days")
	}
}

// Hyperliquid keeps one agent per name, so a terminal on a laptop that minted
// under production's name revoked production's key the moment its wallet
// approved, and the account then traded from neither until reconnected. Each
// deployment names its own.
func TestAgentNameIsTheDeployments(t *testing.T) {
	t.Cleanup(func() { SetAgentName("") })
	now := time.UnixMilli(1_790_000_000_000)

	SetAgentName("  Awansi dev ")
	a, err := NewAgent(now)
	if err != nil {
		t.Fatal(err)
	}
	if AgentName() != "Awansi dev" || a.Name != "Awansi dev valid_until "+jsonInt(a.ValidUntil) {
		t.Errorf("named %q, minted %q", AgentName(), a.Name)
	}

	SetAgentName("")
	if AgentName() != "Awansi" {
		t.Errorf("unset, named %q; production's name is Awansi", AgentName())
	}
}

func jsonInt(n int64) string { b, _ := json.Marshal(n); return string(b) }

// The signature the wallet makes recovers to the wallet, on whatever chain it
// signed on, and a signature over anything else does not.
func TestApprovalSignatureRecoversTheWallet(t *testing.T) {
	a, err := NewAgent(time.Now())
	if err != nil {
		t.Fatal(err)
	}
	for _, chain := range []int64{42161, 1, 421614} {
		sig, wallet := walletSign(t, a.ApprovalTypedData(chain))
		got, err := a.SignerOf(chain, sig)
		if err != nil || got != wallet {
			t.Errorf("chain %d: recovered %s, %v, want %s", chain, got, err, wallet)
		}
		// Signed on one chain and claimed for another is a different message.
		if got, _ := a.SignerOf(chain+1, sig); got == wallet {
			t.Errorf("chain %d: a signature recovered the wallet on another chain", chain)
		}
	}
	if _, err := a.SignerOf(1, "0x1234"); err == nil {
		t.Error("a short signature was read")
	}
}

// The typed data the browser is handed is the shape a wallet takes, and the
// hash is what it would hash: field order is part of it.
func TestApprovalTypedDataShape(t *testing.T) {
	a, _ := NewAgent(time.Now())
	td := a.ApprovalTypedData(42161)
	b, err := json.Marshal(td)
	if err != nil {
		t.Fatal(err)
	}
	var back apitypes.TypedData
	if err := json.Unmarshal(b, &back); err != nil {
		t.Fatal(err)
	}
	h1, _, err := apitypes.TypedDataAndHash(td)
	if err != nil {
		t.Fatal(err)
	}
	h2, _, err := apitypes.TypedDataAndHash(back)
	if err != nil {
		t.Fatal(err)
	}
	if string(h1) != string(h2) {
		t.Error("the typed data does not survive the trip to the browser and back")
	}
	fields := td.Types["HyperliquidTransaction:ApproveAgent"]
	want := []string{"hyperliquidChain", "agentAddress", "agentName", "nonce"}
	for i, f := range fields {
		if f.Name != want[i] {
			t.Fatalf("field %d is %s, want %s: the order is part of the hash", i, f.Name, want[i])
		}
	}
	if td.Domain.Name != "HyperliquidSignTransaction" || td.Domain.Version != "1" ||
		td.Domain.VerifyingContract != "0x0000000000000000000000000000000000000000" {
		t.Errorf("domain %+v", td.Domain)
	}
}

// The approval goes to /exchange as the wallet signed it: the chain it signed
// on as signatureChainId, the signature split as the venue reads one.
func TestApproveDeliversTheWalletsSignature(t *testing.T) {
	a, _ := NewAgent(time.Now())
	sig, _ := walletSign(t, a.ApprovalTypedData(42161))

	var got map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/exchange" {
			http.NotFound(w, r)
			return
		}
		b, _ := io.ReadAll(r.Body)
		_ = json.Unmarshal(b, &got)
		_, _ = w.Write([]byte(`{"status":"ok","response":{"type":"default"}}`))
	}))
	defer srv.Close()
	m := &Market{base: srv.URL, http: srv.Client()}

	if err := m.Approve(context.Background(), a, 42161, sig); err != nil {
		t.Fatal(err)
	}
	action := got["action"].(map[string]any)
	if action["type"] != "approveAgent" || action["signatureChainId"] != "0xa4b1" ||
		action["hyperliquidChain"] != "Mainnet" || action["agentAddress"] != a.Address ||
		action["agentName"] != a.Name || action["nonce"] != float64(a.Nonce) {
		t.Errorf("action %v", action)
	}
	s := got["signature"].(map[string]any)
	if v := s["v"]; v != float64(27) && v != float64(28) {
		t.Errorf("v %v", v)
	}
	if r, _ := s["r"].(string); len(r) != 66 {
		t.Errorf("r %v", s["r"])
	}
	if got["nonce"] != float64(a.Nonce) {
		t.Errorf("nonce %v", got["nonce"])
	}
}

// A refusal comes back in the venue's words.
func TestApproveRefusalIsSaid(t *testing.T) {
	a, _ := NewAgent(time.Now())
	sig, _ := walletSign(t, a.ApprovalTypedData(1))
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"status":"err","response":"Must deposit before performing actions."}`))
	}))
	defer srv.Close()
	m := &Market{base: srv.URL, http: srv.Client()}
	err := m.Approve(context.Background(), a, 1, sig)
	if err == nil || !strings.Contains(err.Error(), "Must deposit") {
		t.Errorf("got %v", err)
	}
}
