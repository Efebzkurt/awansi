package trader

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/ethereum/go-ethereum/crypto"
)

// A Hyperliquid key is proved differently from an exchange key.
//
// Everything about an account there is public by address: its balance, its
// positions, its orders. So reading the account proves nothing about the key; a key that was never approved, or one that expired
// last week, reads the account as well as a good one. What proves it is the
// venue's own record of who may sign for the address, and what makes it safe to
// hold is that the signer is an agent and not the wallet itself.

// ErrHLWalletKey refuses the wallet's own private key.
//
// The withdrawal refusal's counterpart. An agent can trade and cannot move
// funds; the wallet's key can do both, and holding it here would turn a breach
// of this service into an emptied wallet.
var ErrHLWalletKey = errors.New("that is your wallet's own private key, which can withdraw. " +
	"Create an API wallet on Hyperliquid instead and paste its key: an API wallet can trade " +
	"but can never move funds")

// ErrHLSubAccount refuses an address this terminal cannot trade yet.
var ErrHLSubAccount = errors.New("that address is a Hyperliquid sub-account or vault, which " +
	"this terminal does not trade yet. Connect your main wallet's address")

// hlSigner is the address a private key signs as.
func hlSigner(key string) (string, error) {
	pk, err := crypto.HexToECDSA(strings.TrimPrefix(strings.TrimPrefix(key, "0x"), "0X"))
	if err != nil {
		return "", errors.New("the API wallet private key is not a valid key")
	}
	return strings.ToLower(crypto.PubkeyToAddress(pk.PublicKey).Hex()), nil
}

// hlAgent is what Hyperliquid says about one signer and the account.
type hlAgent struct {
	signer string
	// approved is whether the venue lists the signer as an agent of the
	// account. Anything else, a plain user or an agent of somebody else, is
	// a key that cannot sign for it.
	approved bool
	// owner is whose agent the signer is, when it is somebody's.
	owner string
	// name and validUntil are the agent's, from the account's list of named
	// agents. An unnamed agent is not in that list.
	name       string
	validUntil int64
	named      bool
	// accountRole is the account's own role: user, subAccount, vault.
	accountRole string
}

// hlRole asks userRole about any address, at the venue's price of sixty.
func (t *Trader) hlRole(ctx context.Context, addr string) (role, user string, err error) {
	var resp struct {
		Role string `json:"role"`
		Data struct {
			User   string `json:"user"`
			Master string `json:"master"`
		} `json:"data"`
	}
	if err := t.hlInfoFor(ctx, 60, addr, map[string]any{"type": "userRole"}, &resp); err != nil {
		return "", "", err
	}
	return resp.Role, strings.ToLower(resp.Data.User), nil
}

// hlAgentState asks the venue whether this trader's key may sign for its
// account, and for how long.
func (t *Trader) hlAgentState(ctx context.Context) (hlAgent, error) {
	c := t.hl
	a := hlAgent{signer: c.signer}
	if c.signer == "" {
		return a, errors.New("hyperliquid: no signer on this key")
	}
	role, owner, err := t.hlRole(ctx, c.signer)
	if err != nil {
		return a, err
	}
	a.owner = owner
	a.approved = role == "agent" && owner == c.user

	if a.accountRole, _, err = t.hlRole(ctx, c.user); err != nil {
		return a, err
	}

	// Read loosely: the list is a nicety on top of the role, which is what
	// decides, and an account with no named agents may answer it with
	// nothing at all.
	var agents any
	if err := t.hlInfo(ctx, 20, map[string]any{"type": "extraAgents"}, &agents); err != nil {
		return a, err
	}
	list, _ := agents.([]any)
	for _, item := range list {
		ag := asMap(item)
		if addr, _ := ag["address"].(string); strings.EqualFold(addr, c.signer) {
			a.name, _ = ag["name"].(string)
			if v, ok := asFloat(ag["validUntil"]); ok {
				a.validUntil = int64(v)
			}
			a.named = true
		}
	}
	return a, nil
}

// hlPreflight proves a Hyperliquid key, and refuses the ones that should not
// be held.
func (t *Trader) hlPreflight(ctx context.Context) (domain.KeyInfo, error) {
	c := t.hl
	info := domain.KeyInfo{Address: c.user}
	if c.signer == c.user {
		info.CanWithdraw = true
		return info, ErrHLWalletKey
	}

	if _, err := t.Markets(ctx); err != nil {
		return info, err
	}
	a, err := t.hlAgentState(ctx)
	if err != nil {
		return info, fmt.Errorf("Hyperliquid could not be asked about this key: %w", err)
	}
	switch {
	case a.accountRole == "subAccount" || a.accountRole == "vault":
		return info, ErrHLSubAccount
	case !a.approved && a.owner != "" && a.owner != c.user:
		return info, fmt.Errorf("this API wallet belongs to a different address, %s. "+
			"Paste the address it was created for, or create one for this address", a.owner)
	case !a.approved:
		return info, errors.New("Hyperliquid does not list this key as an API wallet for that " +
			"address. It may not have been approved, or it may have expired or been replaced " +
			"by a newer one. Create a new API wallet and paste its key")
	}
	info.AgentName, info.ExpiresMS = a.name, a.validUntil
	if !a.named {
		// The unnamed agent is replaced by the next unnamed one anybody
		// approves for this address, Hyperliquid's own app included.
		info.Note = "this API wallet has no name, so approving another unnamed one, from " +
			"Hyperliquid's own app or anywhere else, replaces it. Give it a name when you create it"
	}

	bal, err := t.Balance(ctx)
	if err != nil {
		return info, fmt.Errorf("this key could not read your balance: %w", err)
	}
	info.CanRead = true
	for _, row := range bal.Assets {
		info.Assets = append(info.Assets, row.Asset)
	}
	if len(info.Assets) == 0 && bal.Asset != "" {
		info.Assets = []string{bal.Asset}
	}
	if _, err := t.Positions(ctx); err != nil {
		return info, fmt.Errorf("this key cannot see your positions: %w", err)
	}
	// An approved agent can trade, by definition, and can never withdraw.
	info.CanTrade = true
	return info, nil
}

// keyCheckEvery is how often a held Hyperliquid key is asked about again.
// The question costs a hundred and forty of the IP's weight, and an agent
// changes only when somebody approves another or it reaches its date.
const keyCheckEvery = 30 * time.Minute

// KeyProblem says whether the venue has stopped accepting this key, for the
// venue where reading the account proves nothing about it.
//
// Hyperliquid only; every other venue's key is proved by the balance read the
// account makes anyway. Remembered for keyCheckEvery, and a failure to ask is
// not a problem with the key.
func (t *Trader) KeyProblem(ctx context.Context) (string, bool) {
	if t.venue != domain.Hyperliquid {
		return "", false
	}
	t.keyMu.Lock()
	defer t.keyMu.Unlock()
	if !t.keyAt.IsZero() && time.Since(t.keyAt) < keyCheckEvery {
		return t.keyNote, t.keyBad
	}
	a, err := t.hlAgentState(ctx)
	if err != nil {
		return t.keyNote, t.keyBad
	}
	t.keyAt = time.Now()
	t.keyBad, t.keyNote = false, ""
	switch {
	case !a.approved:
		t.keyBad = true
		t.keyNote = "Hyperliquid no longer lists this API wallet for your address, so it cannot " +
			"trade. It may have expired or been replaced. Renew it in the exchange panel"
	case a.validUntil > 0 && time.Now().UnixMilli() > a.validUntil:
		t.keyBad = true
		t.keyNote = "this API wallet expired on " +
			time.UnixMilli(a.validUntil).UTC().Format("2 Jan 2006") + ". Renew it in the exchange panel"
	}
	return t.keyNote, t.keyBad
}

// hlInfoFor is hlInfo about an address other than the account's own.
func (t *Trader) hlInfoFor(ctx context.Context, weight float64, addr string, req map[string]any, out any) error {
	if err := hyperliquid.Budget.TakeLeaving(ctx, weight, hyperliquid.AccountReserve(ctx)); err != nil {
		return err
	}
	req["user"] = addr
	return t.hlPost(ctx, req, out)
}
