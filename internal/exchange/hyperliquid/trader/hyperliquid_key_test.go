package trader

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// agentWorld is how the fake venue answers about keys: each address's role
// and owner, and the account's named agents.
type agentWorld struct {
	roles  map[string]map[string]any
	agents []map[string]any
}

func (w agentWorld) answer(f *fakeHL) {
	base := f.onInfo
	f.onInfo = func(req map[string]any) (any, bool) {
		switch req["type"] {
		case "userRole":
			if r, ok := w.roles[strings.ToLower(req["user"].(string))]; ok {
				return r, true
			}
			return map[string]any{"role": "user"}, true
		case "extraAgents":
			return w.agents, true
		}
		if base != nil {
			return base(req)
		}
		return nil, false
	}
}

func testSigner(t *testing.T) string {
	t.Helper()
	s, err := hlSigner(testHLKey)
	if err != nil {
		t.Fatal(err)
	}
	return s
}

// An approved, named agent is held, with the account it signs for, its name
// and its date.
func TestHyperliquidPreflightHoldsAnApprovedAgent(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	signer := testSigner(t)
	agentWorld{
		roles:  map[string]map[string]any{signer: {"role": "agent", "data": map[string]any{"user": testHLAddress}}},
		agents: []map[string]any{{"name": "awansi", "address": signer, "validUntil": 1800709059953}},
	}.answer(f)
	tr := newHLTrader(t)

	info, err := tr.Preflight(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !info.CanRead || !info.CanTrade || info.CanWithdraw {
		t.Errorf("checks %+v", info)
	}
	if info.Address != testHLAddress || info.AgentName != "awansi" || info.ExpiresMS != 1800709059953 {
		t.Errorf("key %+v", info)
	}
	if info.Note != "" {
		t.Errorf("a named agent was warned about: %q", info.Note)
	}
}

// The wallet's own key is refused before anything is asked of the venue.
func TestHyperliquidPreflightRefusesTheWalletKey(t *testing.T) {
	f := newFakeHL(t)
	signer := testSigner(t)
	tr, err := New(domain.Hyperliquid, secrets.Secret{APIKey: signer, APISecret: testHLKey}, false, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer tr.Close()

	info, err := tr.Preflight(context.Background())
	if !errors.Is(err, ErrHLWalletKey) || !info.CanWithdraw {
		t.Fatalf("wallet key: %v, can withdraw %v", err, info.CanWithdraw)
	}
	if n := countInfo(f, "userRole"); n != 0 {
		t.Errorf("%d role questions asked about a key refused on sight", n)
	}
}

// The ways a key is wrong, each said in words.
func TestHyperliquidPreflightRefusals(t *testing.T) {
	signer := "" // filled per case
	for _, c := range []struct {
		name  string
		world func(signer string) agentWorld
		want  string
		is    error
	}{
		{"never approved, or expired", func(string) agentWorld { return agentWorld{} },
			"does not list this key", nil},
		{"somebody else's agent", func(s string) agentWorld {
			return agentWorld{roles: map[string]map[string]any{s: {"role": "agent",
				"data": map[string]any{"user": "0x2222222222222222222222222222222222222222"}}}}
		}, "different address, 0x2222", nil},
		{"a sub-account", func(s string) agentWorld {
			return agentWorld{roles: map[string]map[string]any{
				s:             {"role": "agent", "data": map[string]any{"user": testHLAddress}},
				testHLAddress: {"role": "subAccount", "data": map[string]any{"master": "0x3333333333333333333333333333333333333333"}},
			}}
		}, "", ErrHLSubAccount},
	} {
		t.Run(c.name, func(t *testing.T) {
			f := newFakeHL(t)
			capturedAccount(t, f)
			signer = testSigner(t)
			c.world(signer).answer(f)
			tr := newHLTrader(t)
			_, err := tr.Preflight(context.Background())
			if err == nil {
				t.Fatal("held")
			}
			if c.is != nil && !errors.Is(err, c.is) {
				t.Errorf("got %v, want %v", err, c.is)
			}
			if c.want != "" && !strings.Contains(err.Error(), c.want) {
				t.Errorf("got %q, want it to say %q", err, c.want)
			}
		})
	}
}

// An unnamed agent is held and warned about: the next unnamed one approved for
// the address replaces it.
func TestHyperliquidPreflightWarnsAboutAnUnnamedAgent(t *testing.T) {
	f := newFakeHL(t)
	capturedAccount(t, f)
	signer := testSigner(t)
	agentWorld{roles: map[string]map[string]any{
		signer: {"role": "agent", "data": map[string]any{"user": testHLAddress}},
	}}.answer(f)
	tr := newHLTrader(t)
	info, err := tr.Preflight(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(info.Note, "no name") {
		t.Errorf("note %q", info.Note)
	}
}

// A held key the venue stops accepting is a problem, found by asking the
// venue, and the answer is remembered rather than asked for every pass.
func TestHyperliquidKeyProblem(t *testing.T) {
	f := newFakeHL(t)
	signer := testSigner(t)
	world := agentWorld{roles: map[string]map[string]any{
		signer: {"role": "agent", "data": map[string]any{"user": testHLAddress}},
	}}
	world.answer(f)
	tr := newHLTrader(t)
	ctx := context.Background()

	if note, bad := tr.KeyProblem(ctx); bad {
		t.Fatalf("an approved agent is a problem: %q", note)
	}
	if _, bad := tr.KeyProblem(ctx); bad {
		t.Fatal("second ask")
	}
	if n := countInfo(f, "userRole"); n != 2 {
		t.Errorf("%d role questions for two checks inside the interval, want the first pass's 2", n)
	}

	// Replaced in Hyperliquid's own app: the signer is a plain user now.
	delete(world.roles, signer)
	tr.keyMu.Lock()
	tr.keyAt = tr.keyAt.Add(-keyCheckEvery)
	tr.keyMu.Unlock()
	note, bad := tr.KeyProblem(ctx)
	if !bad || !strings.Contains(note, "Renew") {
		t.Errorf("a replaced agent: bad %v note %q", bad, note)
	}
}
