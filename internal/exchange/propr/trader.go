// Package propr trades a Propr account: a prop firm's simulated account that
// fills against Hyperliquid's markets. See domain.Propr for why it exists and
// who it is open to, and docs/venue-risks.md for what it costs.
//
// Everything Propr-specific is in this package. Its market data is
// Hyperliquid's, under Propr's name (Market). Its account is read here and
// relayed by the daemon (Stream), because Propr's socket wants the key in a
// header and a browser cannot send one.
//
// Three things differ from Hyperliquid and are absorbed here rather than
// leaking upward:
//
//   - Propr keeps a long and a short on one coin apart, and a sell sent
//     against a long opens a short beside it unless it says it reduces. This
//     terminal is one-way, so a sell against a long is sent reduce-only, and
//     one bigger than the long is refused rather than flipping.
//   - There is no modify. Moving an order is a cancel and a new order.
//   - The account is a challenge attempt. A failed or passed challenge ends
//     its account and a new one starts with a new id, so the id is looked up
//     rather than stored.
package propr

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// Trader is one Propr key.
type Trader struct {
	venue domain.Venue
	api   *client
	wsURL string
	log   *slog.Logger

	mu      sync.Mutex
	attempt wireAttempt // the active attempt, as last read
	readAt  time.Time
	// chosen is the account the person picked among their active challenges,
	// or "" for the automatic choice (pickAttempt). See UseAccount.
	chosen string

	instMu   sync.Mutex
	insts    map[domain.Symbol]domain.Instrument
	coins    map[domain.Symbol]string
	limits   wireLeverageLimits
	instTime time.Time

	legsMu    sync.Mutex
	legsLocks map[domain.Symbol]*sync.Mutex

	// known is every market setting read or written here. Propr has no call
	// that lists them all, see MarketSettings.
	setMu sync.Mutex
	known map[domain.Symbol]domain.MarketSetting

	// held is the breakout entries kept here, see held.go.
	held heldBook
}

var (
	_ exchange.Trader = (*Trader)(nil)
	_ exchange.Market = (*Market)(nil)
)

// New builds a trader for one key. Propr has one key and no secret; the key
// is read from APIKey, and APISecret carries a copy of it only because a
// stored credential must have both.
func New(sec secrets.Secret, log *slog.Logger) (*Trader, error) {
	key := strings.TrimSpace(sec.APIKey)
	if key == "" {
		key = strings.TrimSpace(sec.APISecret)
	}
	if !strings.HasPrefix(key, "pk_") {
		return nil, errors.New("propr: that is not a Propr API key, they start with pk_")
	}
	if log == nil {
		log = slog.Default()
	}
	return &Trader{
		venue: domain.Propr, api: newClient(APIBase, key), wsURL: WSURL,
		log: log.With("venue", domain.Propr),
	}, nil
}

func (t *Trader) Venue() domain.Venue { return t.venue }

func (t *Trader) Close() error { return nil }

// call bounds one request.
func (t *Trader) call(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(ctx, callTimeout)
}

// attemptFresh is how long a read of the active attempt stands in for the
// next one. The account id it names changes only when a challenge ends.
const attemptFresh = 30 * time.Second

// active reads the attempt this terminal trades, at most every attemptFresh.
func (t *Trader) active(ctx context.Context, force bool) (wireAttempt, error) {
	t.mu.Lock()
	if !force && t.attempt.AccountID != "" && time.Since(t.readAt) < attemptFresh {
		a := t.attempt
		t.mu.Unlock()
		return a, nil
	}
	chosen := t.chosen
	t.mu.Unlock()

	list, err := t.activeAttempts(ctx)
	if err != nil {
		return wireAttempt{}, err
	}
	a, ok := pickAttempt(list, chosen)
	if !ok {
		return wireAttempt{}, errors.New("propr: there is no active challenge on this account. " +
			"Start one on app.propr.xyz, then check the connection again")
	}
	t.mu.Lock()
	t.attempt, t.readAt = a, time.Now()
	t.mu.Unlock()
	return a, nil
}

// activeAttempts is every challenge on this key that is still running.
func (t *Trader) activeAttempts(ctx context.Context) ([]wireAttempt, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wireAttempt]
	if err := t.api.do(cctx, "GET", "/challenge-attempts?status=active&limit=50", nil, &resp); err != nil {
		return nil, err
	}
	return resp.Data, nil
}

// pickAttempt chooses which active attempt to trade: the one picked, while it
// is still active, and otherwise the newest paid one, with the free trial
// only when there is nothing else. Somebody holding both is trading for the
// funded one unless they say otherwise.
func pickAttempt(list []wireAttempt, chosen string) (wireAttempt, bool) {
	if len(list) == 0 {
		return wireAttempt{}, false
	}
	if chosen != "" {
		for _, a := range list {
			if a.AccountID == chosen {
				return a, true
			}
		}
	}
	sorted := append([]wireAttempt(nil), list...)
	sort.SliceStable(sorted, func(i, j int) bool {
		pi, pj := isTrial(sorted[i]), isTrial(sorted[j])
		if pi != pj {
			return !pi
		}
		return sorted[i].StartedAt > sorted[j].StartedAt
	})
	return sorted[0], true
}

func isTrial(a wireAttempt) bool {
	return a.Challenge.Slug == "free-trial" || strings.Contains(strings.ToLower(string(a.Challenge.Name)), "trial") ||
		a.Account.Type == "demo"
}

// UseAccount picks which active challenge this key trades, by its account
// id, "" for the automatic choice. Set when the trader is built from the
// stored choice; a pick that has since ended falls back to pickAttempt's rule.
func (t *Trader) UseAccount(id string) {
	t.mu.Lock()
	t.chosen = strings.TrimSpace(id)
	t.attempt, t.readAt = wireAttempt{}, time.Time{}
	t.mu.Unlock()
}

// ChallengeAccount is one active challenge, as the account picker lists it.
type ChallengeAccount struct {
	AccountID string  `json:"account_id"`
	Label     string  `json:"label"`
	Balance   float64 `json:"balance"`
	Trial     bool    `json:"trial"`
	StartedAt string  `json:"started_at"`
	Trading   bool    `json:"trading"`
}

// Accounts lists every active challenge on this key, the one traded marked.
func (t *Trader) Accounts(ctx context.Context) ([]ChallengeAccount, error) {
	list, err := t.activeAttempts(ctx)
	if err != nil {
		return nil, err
	}
	t.mu.Lock()
	chosen := t.chosen
	t.mu.Unlock()
	using, _ := pickAttempt(list, chosen)
	out := make([]ChallengeAccount, 0, len(list))
	for _, a := range list {
		out = append(out, ChallengeAccount{
			AccountID: a.AccountID, Label: label(a), Balance: num(a.Account.Balance),
			Trial: isTrial(a), StartedAt: a.StartedAt, Trading: a.AccountID == using.AccountID,
		})
	}
	sort.SliceStable(out, func(i, j int) bool { return out[i].StartedAt > out[j].StartedAt })
	return out, nil
}

// accountID is the account every trading call is made on.
func (t *Trader) accountID(ctx context.Context) (string, error) {
	a, err := t.active(ctx, false)
	if err != nil {
		return "", err
	}
	return a.AccountID, nil
}

// label names the attempt for a person: "Free Trial 5,000", "Silver 50,000".
func label(a wireAttempt) string {
	name := string(a.Challenge.Name)
	if name == "" {
		name = a.Challenge.Slug
	}
	if size := num(a.Challenge.InitialBalance); size > 0 {
		return fmt.Sprintf("%s %s", name, thousands(size))
	}
	return name
}

func thousands(v float64) string {
	s := fmt.Sprintf("%.0f", v)
	var b strings.Builder
	for i, r := range s {
		if i > 0 && (len(s)-i)%3 == 0 {
			b.WriteByte(',')
		}
		b.WriteRune(r)
	}
	return b.String()
}

// Preflight proves the key reads an account with an active challenge.
// Read-only: connecting never places anything.
func (t *Trader) Preflight(ctx context.Context) (domain.KeyInfo, error) {
	a, err := t.active(ctx, true)
	if err != nil {
		return domain.KeyInfo{}, err
	}
	return domain.KeyInfo{
		CanRead: true, CanTrade: true,
		Assets: []string{settle},
		Note:   "Trading " + label(a),
	}, nil
}

// KeyProblem: a signed read already proves a Propr key, so there is nothing
// further to ask.
func (t *Trader) KeyProblem(context.Context) (string, bool) { return "", false }

// instFresh is how long the market list stands.
const instFresh = 10 * time.Minute

// Markets is Hyperliquid's listing with Propr's leverage caps on it.
func (t *Trader) Markets(ctx context.Context) (map[domain.Symbol]domain.Instrument, error) {
	t.instMu.Lock()
	if t.insts != nil && time.Since(t.instTime) < instFresh {
		out := t.insts
		t.instMu.Unlock()
		return out, nil
	}
	t.instMu.Unlock()

	list, err := hyperliquid.Shared().Instruments(ctx)
	if err != nil {
		return nil, err
	}
	var limits wireLeverageLimits
	cctx, cancel := t.call(ctx)
	defer cancel()
	if err := t.api.do(cctx, "GET", "/leverage-limits/effective", nil, &limits); err != nil {
		return nil, err
	}
	insts := make(map[domain.Symbol]domain.Instrument, len(list))
	coins := make(map[domain.Symbol]string, len(list))
	for _, in := range list {
		coin := coinOf(in)
		in.MaxLeverage = maxLeverage(limits, coin, in.Class)
		insts[in.Symbol] = in
		coins[in.Symbol] = coin
	}
	t.instMu.Lock()
	t.insts, t.coins, t.limits, t.instTime = insts, coins, limits, time.Now()
	t.instMu.Unlock()
	return insts, nil
}

// coinOf is the name Propr takes for a market: Hyperliquid's coin, "BTC" or
// "xyz:TSLA", in its own case (kPEPE).
func coinOf(in domain.Instrument) string {
	if in.Dex != "" {
		return in.Dex + ":" + in.Base
	}
	return in.Base
}

// maxLeverage is Propr's cap on one market: its own figure for the coin when it
// names one, otherwise the default for the market's class.
func maxLeverage(l wireLeverageLimits, coin, class string) int {
	if v, ok := l.Overrides[coin]; ok && v > 0 {
		return v
	}
	key := class
	switch class {
	case hyperliquid.ClassStock:
		key = "equity"
	case hyperliquid.ClassPreIPO:
		key = "pre_ipo"
	case "", hyperliquid.ClassOther:
		key = hyperliquid.ClassCrypto
	}
	if v, ok := l.Defaults[key]; ok && v > 0 {
		return v
	}
	if v, ok := l.Defaults[hyperliquid.ClassCrypto]; ok && v > 0 {
		return v
	}
	return 1
}

// market is one symbol's instrument and Propr name.
func (t *Trader) market(ctx context.Context, sym domain.Symbol) (domain.Instrument, string, error) {
	insts, err := t.Markets(ctx)
	if err != nil {
		return domain.Instrument{}, "", err
	}
	in, ok := insts[sym]
	if !ok {
		return domain.Instrument{}, "", fmt.Errorf("propr: %s is not a market Propr lists", sym)
	}
	t.instMu.Lock()
	coin := t.coins[sym]
	t.instMu.Unlock()
	return in, coin, nil
}

func (t *Trader) Warm(ctx context.Context) error {
	if _, err := t.active(ctx, false); err != nil {
		return err
	}
	_, err := t.Markets(ctx)
	return err
}

func (t *Trader) Listed(ctx context.Context, sym domain.Symbol) bool {
	_, _, err := t.market(ctx, sym)
	return err == nil
}

// LeverageTiers is one tier per market at Propr's leverage cap. Propr states
// no position size limit per market, so the tier names none (zero), which the
// order path and the ticket both read as "no cap stated" rather than drawing a
// made-up figure; Propr refuses an order over its own limit itself.
func (t *Trader) LeverageTiers(ctx context.Context) (map[domain.Symbol][]domain.LeverageTier, error) {
	insts, err := t.Markets(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[domain.Symbol][]domain.LeverageTier, len(insts))
	for sym, in := range insts {
		out[sym] = []domain.LeverageTier{{MaxLeverage: in.MaxLeverage}}
	}
	return out, nil
}

// Balance is the challenge account's equity and what is free for a new order.
func (t *Trader) Balance(ctx context.Context) (domain.VenueBalance, error) {
	a, err := t.active(ctx, true)
	if err != nil {
		return domain.VenueBalance{}, err
	}
	return a.Account.balance(), nil
}

// AccountSource is never asked of a venue that streams through the daemon,
// see Stream. Answered with an error so a caller that does ask is told why.
func (t *Trader) AccountSource(context.Context) (domain.AccountSource, error) {
	return domain.AccountSource{}, errors.New("propr: the daemon reads this account, not the browser")
}

// History: see history.go.
