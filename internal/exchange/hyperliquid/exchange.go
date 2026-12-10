package hyperliquid

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"encoding/json"
	"fmt"
	"net/http"
	"time"

	"github.com/efebzkurt/awansi/internal/httpx"
)

// TestnetAPIBase is the REST host of Hyperliquid's testnet, where a daemon
// started with --sandbox sends everything signed.
const TestnetAPIBase = "https://api.hyperliquid-testnet.xyz"

// Exchange sends signed actions for one agent key.
//
// One per account: the nonces are the key's, and two Exchanges for one key
// could hand out the same one.
type Exchange struct {
	base    string
	http    *http.Client
	key     *ecdsa.PrivateKey
	mainnet bool
	nonces  Nonces
}

// NewExchange is an Exchange on the host given, the mainnet's or the testnet's.
func NewExchange(base string, key *ecdsa.PrivateKey, mainnet bool) *Exchange {
	return &Exchange{
		base: base, key: key, mainnet: mainnet,
		http: &http.Client{Timeout: 30 * time.Second},
	}
}

// Signer is the address the key signs as: the agent's, not the account's.
func (e *Exchange) Signer() string { return KeyAddress(e.key) }

// Answer is what the venue said to an action it took.
//
// Statuses carries one entry per order in an order, cancel or modify action,
// each in one of the venue's shapes: {"resting":{"oid":..}}, {"filled":{..}},
// {"error":".."}, or a bare string such as "success" or "waitingForTrigger".
// Settings answer with no statuses at all.
type Answer struct {
	Type     string
	Statuses []json.RawMessage
}

// Refused is the venue saying no to the whole request.
//
// The reply is kept whole in the message, as the venue wrote it, so what reads
// a venue's sentence out of an error finds it: see the trader's venueSaid.
type Refused struct {
	Body string
}

func (e Refused) Error() string { return "hyperliquid " + e.Body }

// Send signs an action and posts it.
//
// A request that reaches the venue and is refused is a Refused, and so is one
// it took with an order inside refused: {"status":"ok"} carrying {"error":..}
// for one of its statuses is how "Insufficient margin" and the ten dollar
// minimum arrive. Either way nothing happened, and the reply is in the error. One that
// never gets an answer is the transport's error, wrapping the context's when
// the deadline passed, and the difference matters: a refused order did not
// happen, and one that went unanswered may be resting on the book.
func (e *Exchange) Send(ctx context.Context, action any) (Answer, error) {
	nonce := e.nonces.Next()
	sig, err := SignAction(e.key, action, nonce, e.mainnet)
	if err != nil {
		return Answer{}, err
	}
	raw, err := json.Marshal(map[string]any{"action": action, "nonce": nonce, "signature": sig})
	if err != nil {
		return Answer{}, err
	}
	// One unit of the process's allowance per request. The venue weighs an
	// action at one plus one per forty orders in it, and nothing here sends
	// forty at once.
	if err := Budget.Take(ctx, 1); err != nil {
		return Answer{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, e.base+"/exchange", bytes.NewReader(raw))
	if err != nil {
		return Answer{}, err
	}
	req.Header.Set("Content-Type", "application/json")

	var body json.RawMessage
	if err := httpx.DoJSON(e.http, req, &body, "hyperliquid"); err != nil {
		return Answer{}, err
	}
	var resp struct {
		Status   string          `json:"status"`
		Response json.RawMessage `json:"response"`
	}
	if err := json.Unmarshal(body, &resp); err != nil {
		return Answer{}, fmt.Errorf("hyperliquid: the answer could not be read: %w", err)
	}
	if resp.Status != "ok" {
		return Answer{}, Refused{Body: string(body)}
	}
	var out struct {
		Type string `json:"type"`
		Data struct {
			Statuses []json.RawMessage `json:"statuses"`
		} `json:"data"`
	}
	// A settings answer is {"type":"default"}, with no data to read.
	_ = json.Unmarshal(resp.Response, &out)
	ans := Answer{Type: out.Type, Statuses: out.Data.Statuses}
	for _, st := range ans.Statuses {
		if ReadStatus(st).Error != "" {
			return ans, Refused{Body: string(body)}
		}
	}
	return ans, nil
}

// Status is one entry of an Answer read into its parts. Exactly one of Oid,
// Error and Word says what happened; Filled also carries an Oid.
type Status struct {
	// Oid is the venue's id for an order that rests or filled.
	Oid int64
	// Resting and Filled say which of the two it did.
	Resting, Filled bool
	// AvgPx and TotalSz are what filled, for an order that did.
	AvgPx, TotalSz string
	// Error is the venue's refusal of this one entry.
	Error string
	// Word is a bare answer: "success", "waitingForTrigger", "waitingForFill".
	Word string
}

// ReadStatus reads one entry of an Answer.
func ReadStatus(raw json.RawMessage) Status {
	var word string
	if json.Unmarshal(raw, &word) == nil {
		return Status{Word: word}
	}
	var s struct {
		Resting *struct {
			Oid int64 `json:"oid"`
		} `json:"resting"`
		Filled *struct {
			Oid     int64  `json:"oid"`
			TotalSz string `json:"totalSz"`
			AvgPx   string `json:"avgPx"`
		} `json:"filled"`
		Error string `json:"error"`
	}
	_ = json.Unmarshal(raw, &s)
	switch {
	case s.Resting != nil:
		return Status{Oid: s.Resting.Oid, Resting: true}
	case s.Filled != nil:
		return Status{Oid: s.Filled.Oid, Filled: true, AvgPx: s.Filled.AvgPx, TotalSz: s.Filled.TotalSz}
	}
	return Status{Error: s.Error}
}
