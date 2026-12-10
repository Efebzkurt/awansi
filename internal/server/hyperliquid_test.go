package server

import (
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

func callHandler(t *testing.T, h gin.HandlerFunc, u store.User, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	c, _ := gin.CreateTestContext(rec)
	c.Request = asUser(localRequest("POST", "/api/x", strings.NewReader(body)), u)
	c.Request.Header.Set("Content-Type", "application/json")
	h(c)
	return rec
}

const walletAddr = "0x1111111111111111111111111111111111111111"

// Minting answers with the agent's address and the typed data to sign, and
// never with the agent's key.
func TestHyperliquidAgentIsMintedWithoutItsKey(t *testing.T) {
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}

	rec := callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+walletAddr+`","chain_id":42161}`)
	if rec.Code != http.StatusOK {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	var out struct {
		Agent string             `json:"agent_address"`
		TD    apitypes.TypedData `json:"typed_data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &out); err != nil {
		t.Fatal(err)
	}
	p, ok := s.hlPending.get(u.ID)
	if !ok || p.agent.Address != out.Agent || p.wallet != walletAddr {
		t.Fatalf("pending %+v, answered %s", p, out.Agent)
	}
	if out.TD.Message["agentAddress"] != out.Agent {
		t.Errorf("the typed data names %v, not the agent %s", out.TD.Message["agentAddress"], out.Agent)
	}
	if strings.Contains(rec.Body.String(), strings.TrimPrefix(p.agent.KeyHex(), "0x")) {
		t.Fatal("the agent's private key went to the browser")
	}
	if h := rec.Header().Get("Cache-Control"); h != "no-store" {
		t.Errorf("cache-control %q", h)
	}
}

// A signature from any other wallet is refused here, in words, before the
// venue is asked anything.
func TestHyperliquidApprovalFromAnotherWalletIsRefused(t *testing.T) {
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}
	callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+walletAddr+`","chain_id":42161}`)
	p, _ := s.hlPending.get(u.ID)

	other, _ := crypto.GenerateKey()
	hash, _, err := apitypes.TypedDataAndHash(p.agent.ApprovalTypedData(42161))
	if err != nil {
		t.Fatal(err)
	}
	sig, _ := crypto.Sign(hash, other)
	sig[64] += 27

	rec := callHandler(t, s.handleHyperliquidApprove, u, `{"signature":"`+hexutil.Encode(sig)+`"}`)
	if rec.Code != http.StatusBadRequest || !strings.Contains(rec.Body.String(), "Please sign with the wallet you are connecting") {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if _, ok := s.hlPending.get(u.ID); !ok {
		t.Error("a refused signature threw the pending agent away; the right wallet can still sign it")
	}
}

// An approval with nothing minted, or minted too long ago, says to start
// again.
func TestHyperliquidApprovalWithNothingPending(t *testing.T) {
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}
	rec := callHandler(t, s.handleHyperliquidApprove, u, `{"signature":"0x00"}`)
	if rec.Code != http.StatusConflict {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}

	callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+walletAddr+`","chain_id":1}`)
	s.hlPending.mu.Lock()
	p := s.hlPending.by[u.ID]
	p.at = time.Now().Add(-pendingFor - time.Second)
	s.hlPending.by[u.ID] = p
	s.hlPending.mu.Unlock()
	if rec := callHandler(t, s.handleHyperliquidApprove, u, `{"signature":"0x00"}`); rec.Code != http.StatusConflict {
		t.Errorf("an expired agent: %d %s", rec.Code, rec.Body)
	}
}

// Nothing is minted for an address that is not one.
func TestHyperliquidAgentRefusals(t *testing.T) {
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}
	if rec := callHandler(t, s.handleHyperliquidAgent, u, `{"address":"0x12","chain_id":1}`); rec.Code != http.StatusBadRequest {
		t.Errorf("bad address: %d", rec.Code)
	}
	if rec := callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+walletAddr+`"}`); rec.Code != http.StatusBadRequest {
		t.Errorf("no chain: %d", rec.Code)
	}
}

// signApproval signs the pending agent's approval, and its fee approval when
// there is one, with the wallet's key, the way the embedded wallet does.
func signApproval(t *testing.T, key *ecdsa.PrivateKey, p pendingAgent) string {
	t.Helper()
	sign := func(td apitypes.TypedData) string {
		hash, _, err := apitypes.TypedDataAndHash(td)
		if err != nil {
			t.Fatal(err)
		}
		sig, err := crypto.Sign(hash, key)
		if err != nil {
			t.Fatal(err)
		}
		sig[64] += 27
		return hexutil.Encode(sig)
	}
	return `{"signature":"` + sign(p.agent.ApprovalTypedData(p.chainID)) + `"}`
}

// Two tabs connecting one account at once, as the automatic connect in each
// of them did: the first tab's agent was approved at Hyperliquid and was slow
// to store, while the second minted and approved its own. Hyperliquid kept
// the second, the database kept the first, and the account held a key the
// venue no longer listed. The agent the venue holds and the agent stored must
// be the same one.
func TestHyperliquidApprovalsForOneAccountDoNotCross(t *testing.T) {
	key, _ := crypto.GenerateKey()
	wallet := crypto.PubkeyToAddress(key.PublicKey).Hex()
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}

	var mu sync.Mutex
	var listed, stored string
	firstStoring := make(chan struct{})
	letFirstStore := make(chan struct{})
	s.hlApprove = func(_ context.Context, p pendingAgent, _ approveAgentRequest) error {
		mu.Lock()
		listed = p.agent.Address
		mu.Unlock()
		return nil
	}
	first := ""
	s.hlConnect = func(_ context.Context, _ store.User, sec secrets.Secret) (store.Credential, error) {
		addr := strings.ToLower(crypto.PubkeyToAddress(mustKey(t, sec.APISecret).PublicKey).Hex())
		if addr == first {
			close(firstStoring)
			<-letFirstStore
		}
		mu.Lock()
		stored = addr
		mu.Unlock()
		return store.Credential{Venue: "hyperliquid", Status: "ok"}, nil
	}

	mint := func() pendingAgent {
		rec := callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+wallet+`","chain_id":42161}`)
		if rec.Code != http.StatusOK {
			t.Fatalf("mint: %d %s", rec.Code, rec.Body)
		}
		p, _ := s.hlPending.get(u.ID)
		return p
	}

	a := mint()
	first = a.agent.Address
	firstDone := make(chan *httptest.ResponseRecorder)
	go func() { firstDone <- callHandler(t, s.handleHyperliquidApprove, u, signApproval(t, key, a)) }()
	within(t, firstStoring)

	// The second tab, while the first is still storing its agent.
	b := mint()
	secondDone := make(chan *httptest.ResponseRecorder)
	go func() { secondDone <- callHandler(t, s.handleHyperliquidApprove, u, signApproval(t, key, b)) }()
	time.Sleep(50 * time.Millisecond)
	close(letFirstStore)

	r1, r2 := within(t, firstDone), within(t, secondDone)
	if r1.Code != http.StatusOK {
		t.Fatalf("first approval: %d %s", r1.Code, r1.Body)
	}
	if r2.Code != http.StatusOK {
		t.Fatalf("second approval: %d %s", r2.Code, r2.Body)
	}
	if listed != stored {
		t.Fatalf("Hyperliquid lists %s but the account stored %s", listed, stored)
	}
	if stored != b.agent.Address {
		t.Errorf("stored %s, want the newer agent %s", stored, b.agent.Address)
	}
}

// An agent minted again before its approval had its turn is not sent at
// all: the newer one would only replace it at the venue.
func TestHyperliquidApprovalOfAReplacedAgentIsNotSent(t *testing.T) {
	key, _ := crypto.GenerateKey()
	wallet := crypto.PubkeyToAddress(key.PublicKey).Hex()
	s := quietServer(t, true)
	u := store.User{ID: uuid.New()}
	sent := 0
	s.hlApprove = func(context.Context, pendingAgent, approveAgentRequest) error { sent++; return nil }
	s.hlConnect = func(context.Context, store.User, secrets.Secret) (store.Credential, error) {
		return store.Credential{Venue: "hyperliquid", Status: "ok"}, nil
	}

	callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+wallet+`","chain_id":42161}`)
	a, _ := s.hlPending.get(u.ID)
	done, err := s.hlPending.turn(context.Background(), u.ID)
	if err != nil {
		t.Fatal(err)
	}
	out := make(chan *httptest.ResponseRecorder)
	go func() { out <- callHandler(t, s.handleHyperliquidApprove, u, signApproval(t, key, a)) }()
	time.Sleep(50 * time.Millisecond)
	callHandler(t, s.handleHyperliquidAgent, u, `{"address":"`+wallet+`","chain_id":42161}`)
	done()

	rec := within(t, out)
	if rec.Code != http.StatusConflict || !strings.Contains(rec.Body.String(), "newer connection") {
		t.Fatalf("%d %s", rec.Code, rec.Body)
	}
	if sent != 0 {
		t.Errorf("a replaced agent was sent to the venue %d times", sent)
	}
	if _, ok := s.hlPending.get(u.ID); !ok {
		t.Error("the newer agent was thrown away with the refused one")
	}
}

func mustKey(t *testing.T, hexKey string) *ecdsa.PrivateKey {
	t.Helper()
	k, err := crypto.HexToECDSA(strings.TrimPrefix(hexKey, "0x"))
	if err != nil {
		t.Fatal(err)
	}
	return k
}

// within waits for ch, but not forever: a test of a lock that has gone wrong
// should fail, not hang the suite.
func within[T any](t *testing.T, ch <-chan T) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(10 * time.Second):
		t.Fatal("timed out waiting")
		var zero T
		return zero
	}
}
