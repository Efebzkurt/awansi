package server

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
	"github.com/google/uuid"
)

// Connecting Hyperliquid by wallet: two calls, one either side of the wallet's
// signature. See hyperliquid.Agent for why the agent's key is made here.

// pendingFor is how long a minted agent waits for its wallet to sign. Long
// enough to find the wallet and read what it is asking; an agent never
// approved is simply forgotten.
const pendingFor = 10 * time.Minute

type pendingAgent struct {
	agent   hyperliquid.Agent
	wallet  string
	chainID int64
	at      time.Time
	// gen tells this mint from the next one for the same user, which
	// replaces it. See handleHyperliquidApprove.
	gen uint64
}

// pendingAgents holds minted agents by user, one each: minting another
// replaces the first, which is what pressing Connect twice means.
//
// It also keeps one approval at a time per user. Two tabs connecting the same
// account at once, which the automatic connect in each of them did, sent two
// approvals for two agents under one name: Hyperliquid keeps the one it was
// given last, and the database kept whichever finished storing last, which
// was not always the same one. The account then held a key Hyperliquid no
// longer listed and could not trade.
type pendingAgents struct {
	mu    sync.Mutex
	by    map[uuid.UUID]pendingAgent
	gen   uint64
	turns map[uuid.UUID]chan struct{}
}

func (p *pendingAgents) put(u uuid.UUID, a pendingAgent) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.by == nil {
		p.by = map[uuid.UUID]pendingAgent{}
	}
	p.gen++
	a.gen = p.gen
	// Swept here rather than on a timer: nothing else touches the map.
	for k, v := range p.by {
		if time.Since(v.at) > pendingFor {
			delete(p.by, k)
		}
	}
	p.by[u] = a
}

func (p *pendingAgents) get(u uuid.UUID) (pendingAgent, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	a, ok := p.by[u]
	if !ok || time.Since(a.at) > pendingFor {
		delete(p.by, u)
		return pendingAgent{}, false
	}
	return a, true
}

// dropIf forgets the user's pending agent, but only if it is still the mint
// numbered gen: one minted while that one was being approved is somebody's
// next press, and is kept for it.
func (p *pendingAgents) dropIf(u uuid.UUID, gen uint64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if a, ok := p.by[u]; ok && a.gen == gen {
		delete(p.by, u)
	}
}

// turn waits until no other approval for this user is under way, and
// returns the way to let the next one go. It gives up when ctx does.
func (p *pendingAgents) turn(ctx context.Context, u uuid.UUID) (func(), error) {
	p.mu.Lock()
	if p.turns == nil {
		p.turns = map[uuid.UUID]chan struct{}{}
	}
	ch, ok := p.turns[u]
	if !ok {
		ch = make(chan struct{}, 1)
		p.turns[u] = ch
	}
	p.mu.Unlock()
	select {
	case ch <- struct{}{}:
		return func() { <-ch }, nil
	case <-ctx.Done():
		return nil, ctx.Err()
	}
}

type mintAgentRequest struct {
	Address string `json:"address"`
	ChainID int64  `json:"chain_id"`
}

// handleHyperliquidAgent mints an agent for a wallet to approve, and answers
// with what the wallet is to sign.
func (s *Server) handleHyperliquidAgent(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	if !domain.Hyperliquid.Live() {
		writeErr(w, http.StatusBadRequest, "Hyperliquid cannot be traded from this terminal yet")
		return
	}
	var req mintAgentRequest
	if !decodeJSON(w, r, &req, 1<<10, "could not read that request") {
		return
	}
	wallet, err := hyperliquid.Address(req.Address)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if req.ChainID <= 0 {
		writeErr(w, http.StatusBadRequest, "Your wallet did not say which network it is on. Please press Connect again.")
		return
	}
	agent, err := hyperliquid.NewAgent(time.Now())
	if err != nil {
		s.log.Error("minting a hyperliquid agent", "err", err)
		writeErr(w, http.StatusInternalServerError, "The API wallet could not be created. Please try again.")
		return
	}
	p := pendingAgent{agent: agent, wallet: wallet, chainID: req.ChainID, at: time.Now()}
	out := map[string]any{
		"agent_address": agent.Address,
		"agent_name":    hyperliquid.AgentName(),
		"valid_until":   agent.ValidUntil,
		"typed_data":    agent.ApprovalTypedData(req.ChainID),
	}
	s.hlPending.put(u.ID, p)
	writeJSON(w, http.StatusOK, out)
}

type approveAgentRequest struct {
	Signature string `json:"signature"`
}

// handleHyperliquidApprove delivers the wallet's approval and holds the agent.
//
// The signature is checked here first: one recovering to anybody but the
// wallet the agent was minted for is refused in words before the venue is
// asked. Then the approval goes to Hyperliquid, and then the agent's key goes
// through exactly the connect a pasted key does, preflight and all.
func (s *Server) handleHyperliquidApprove(c *gin.Context) {
	w, r := c.Writer, c.Request
	u, ok := requireUserFrom(w, r)
	if !ok {
		return
	}
	w.Header().Set("Cache-Control", "no-store")
	var req approveAgentRequest
	if !decodeJSON(w, r, &req, 2<<10, "could not read that request") {
		return
	}
	p, ok := s.hlPending.get(u.ID)
	if !ok {
		writeErr(w, http.StatusConflict, "This took too long and has expired. Please press Connect again.")
		return
	}
	signer, err := p.agent.SignerOf(p.chainID, req.Signature)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	if signer != p.wallet {
		writeErr(w, http.StatusBadRequest, "This was signed by "+signer+
			", not by "+p.wallet+". Please sign with the wallet you are connecting.")
		return
	}

	ctx, cancel := timeoutCtx(r, 60*time.Second)
	defer cancel()

	// One approval at a time for this account, from Hyperliquid's answer to
	// the key being stored, so the agent the venue lists last is the one the
	// database holds last. See pendingAgents.
	done, err := s.hlPending.turn(ctx, u.ID)
	if err != nil {
		writeErr(w, http.StatusConflict, "Another connection for this account is still being approved. Please try again in a moment.")
		return
	}
	defer done()

	// Minted again while this one waited, in another tab or by another
	// press: that one is the connection being made now, and approving this
	// one as well would only be replaced by it at the venue.
	if cur, ok := s.hlPending.get(u.ID); !ok || cur.gen != p.gen {
		writeErr(w, http.StatusConflict, "A newer connection was started for this account, so this one was not sent.")
		return
	}

	approve, connect := s.hlApprove, s.hlConnect
	if approve == nil {
		approve = approveAtHyperliquid
	}
	if connect == nil {
		connect = s.connectNewAgent
	}

	if err := approve(ctx, p, req); err != nil {
		s.answer(w, refusal.New(refusal.Upstream, err.Error()))
		return
	}

	sec := secrets.Secret{APIKey: p.wallet, APISecret: p.agent.KeyHex()}
	cred, err := connect(ctx, u, sec)
	if err != nil {
		s.answer(w, err)
		return
	}
	s.hlPending.dropIf(u.ID, p.gen)
	writeJSON(w, http.StatusOK, map[string]any{"connection": toConnection(cred)})
}

// approveAtHyperliquid sends the wallet's approval to the venue.
func approveAtHyperliquid(ctx context.Context, p pendingAgent, req approveAgentRequest) error {
	return hyperliquid.Shared().Approve(ctx, p.agent, p.chainID, req.Signature)
}

// connectNewAgent connects an agent approved a moment ago.
//
// The venue may take a block or two to list it, and a preflight that asks in
// that moment is told the key is not approved. So that one refusal is asked
// again, briefly, before it is believed.
func (s *Server) connectNewAgent(ctx context.Context, u store.User, sec secrets.Secret) (store.Credential, error) {
	var last error
	for attempt := 0; attempt < 4; attempt++ {
		cred, err := s.creds.Connect(ctx, u, domain.Hyperliquid, sec)
		if err == nil {
			return cred, nil
		}
		last = err
		var ref refusal.Error
		if !errors.As(err, &ref) || !strings.Contains(ref.Msg, "does not list this key") {
			return cred, err
		}
		select {
		case <-ctx.Done():
			return cred, last
		case <-time.After(1500 * time.Millisecond):
		}
	}
	return store.Credential{}, last
}
