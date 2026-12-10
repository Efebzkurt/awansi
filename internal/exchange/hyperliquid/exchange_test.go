package hyperliquid

import (
	"context"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"math/big"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/ethereum/go-ethereum/common/hexutil"
	"github.com/ethereum/go-ethereum/common/math"
	"github.com/ethereum/go-ethereum/crypto"
	"github.com/ethereum/go-ethereum/signer/core/apitypes"
)

// venueSigner does what the venue does with a signed request: hashes the
// action it received, and recovers who signed it.
func venueSigner(t *testing.T, body []byte, mainnet bool) string {
	t.Helper()
	var req struct {
		Action    map[string]any `json:"action"`
		Nonce     int64          `json:"nonce"`
		Signature Signature      `json:"signature"`
	}
	if err := json.Unmarshal(body, &req); err != nil {
		t.Fatal(err)
	}
	hash, err := ActionHash(typedAction(t, req.Action), req.Nonce)
	if err != nil {
		t.Fatal(err)
	}
	source := "a"
	if !mainnet {
		source = "b"
	}
	digest, _, err := apitypes.TypedDataAndHash(apitypes.TypedData{
		Types: agentTypes, PrimaryType: "Agent",
		Domain: apitypes.TypedDataDomain{Name: "Exchange", Version: "1",
			ChainId:           (*math.HexOrDecimal256)(big.NewInt(1337)),
			VerifyingContract: "0x0000000000000000000000000000000000000000"},
		Message: apitypes.TypedDataMessage{"source": source, "connectionId": hexutil.Bytes(hash)},
	})
	if err != nil {
		t.Fatal(err)
	}
	r, _ := hex.DecodeString(trimHex(req.Signature.R))
	s, _ := hex.DecodeString(trimHex(req.Signature.S))
	sig := append(append(leftPad(r), leftPad(s)...), byte(req.Signature.V-27))
	pub, err := crypto.SigToPub(digest, sig)
	if err != nil {
		t.Fatal(err)
	}
	return strings.ToLower(crypto.PubkeyToAddress(*pub).Hex())
}

func leftPad(b []byte) []byte { return append(make([]byte, 32-len(b)), b...) }

func TestSendIsSignedByTheAgent(t *testing.T) {
	for _, mainnet := range []bool{true, false} {
		key, _ := AgentKey(goldenAgentKey)
		var recovered string
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			body, _ := io.ReadAll(r.Body)
			recovered = venueSigner(t, body, mainnet)
			_, _ = w.Write([]byte(`{"status":"ok","response":{"type":"order","data":{"statuses":[` +
				`{"resting":{"oid":77}},{"filled":{"oid":78,"totalSz":"0.002","avgPx":"83012.5"}},` +
				`"waitingForTrigger"]}}}`))
		}))
		ex := NewExchange(srv.URL, key, mainnet)
		ans, err := ex.Send(context.Background(), OrderAction{Type: "order", Grouping: "na", Orders: []OrderWire{{
			Asset: 0, IsBuy: true, Price: "83000", Size: "0.001",
			Type: OrderTypeWire{Limit: &LimitWire{Tif: "Gtc"}}, Cloid: "0x0123456789abcdef0123456789abcdef",
		}}})
		srv.Close()
		if err != nil {
			t.Fatal(err)
		}
		if recovered != ex.Signer() {
			t.Errorf("mainnet=%v: the venue recovers %s, the agent is %s", mainnet, recovered, ex.Signer())
		}
		got := []Status{}
		for _, s := range ans.Statuses {
			got = append(got, ReadStatus(s))
		}
		if len(got) != 3 || !got[0].Resting || got[0].Oid != 77 || !got[1].Filled || got[1].AvgPx != "83012.5" ||
			got[2].Word != "waitingForTrigger" {
			t.Errorf("statuses read as %+v", got)
		}
	}
}

// A refused request is a Refused carrying the venue's reply, not an
// unanswered one: the order did not happen. That holds for a refusal of the
// whole request and for an order refused inside an accepted one.
func TestARefusalIsNotASilence(t *testing.T) {
	for _, reply := range []string{
		`{"status":"err","response":"User or API Wallet 0xabc does not exist."}`,
		`{"status":"ok","response":{"type":"order","data":{"statuses":[{"error":"Order must have minimum value of $10. asset=0"}]}}}`,
	} {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			_, _ = w.Write([]byte(reply))
		}))
		key, _ := AgentKey(goldenAgentKey)
		_, err := NewExchange(srv.URL, key, true).Send(context.Background(),
			UpdateLeverageAction{Type: "updateLeverage", Asset: 0, IsCross: true, Leverage: 3})
		srv.Close()
		var no Refused
		if !errors.As(err, &no) || no.Body != reply {
			t.Errorf("refusal read as %v", err)
		}
		if errors.Is(err, context.DeadlineExceeded) {
			t.Error("a refusal reads as a timeout")
		}
	}
}
