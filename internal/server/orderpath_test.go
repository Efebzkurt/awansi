package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/ratelimit"
	"github.com/efebzkurt/awansi/internal/refusal"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/trading"
)

// What handlePlaceOrder answers, branch by branch.
//
// These are characterization tests: they assert what this handler does today,
// not what it ought to do. That is the point. handlePlaceOrder is 245 lines
// interleaving ten concerns, it is about to be pulled apart, and the only safe
// way to pull it apart is to write down every answer it currently gives first,
// by status and by the sentence, because those sentences are what somebody
// reads at the moment an order did not go.
//
// A failure here during a refactor means the refactor changed behaviour.

// --- the fakes ---------------------------------------------------------------

// fakeTrader answers whatever the test wants it to.
type fakeTrader struct {
	markets    map[domain.Symbol]domain.Instrument
	marketsErr error

	positions    []domain.Position
	positionsErr error

	placed    domain.Order
	placeLegs []domain.Order
	placeErr  error
	placeSeen []domain.PlaceOrder // every order this trader was asked to send

	// What the venue says about one order when asked by id.
	orderStatus domain.Order

	// Every order this trader was asked to withdraw, and the refusal it answers
	// with.
	canceled  []canceledOrder
	cancelErr error

	// The per-market margin types the venue reports, and what this trader was
	// asked to change them to.
	marginTypes map[domain.Symbol]string
	marginSet   map[domain.Symbol]string
	marginErr   error

	// The per-market leverage the venue reports, what this trader was asked to
	// set it to, and the refusal it answers with.
	leverages   map[domain.Symbol]int
	leverageSet map[domain.Symbol]int
	leverageErr error

	// The margin this trader was last asked to move on a position, signed the
	// way the caller asked for it, on which market, and the refusal it answers
	// with. Zero for never asked, which is what the guards in front of the
	// venue are checked against.
	marginMoved   float64
	marginSymbol  domain.Symbol
	marginMoveErr error

	amended   []domain.BracketAmend // every bracket amendment it was asked for
	amendLegs []domain.Order
	amendErr  error

	// The other amendment: the entry itself rather than the levels on it.
	orderAmends   []domain.OrderAmend
	orderAmended  domain.Order
	orderAmendErr error
	// Run inside AmendOrder: what the account stream does while a move is in flight.
	amendHook func()

	// How each market is set up at the venue, whether or not anything is open
	// on it: what a one-market read finds, as against marginTypes and
	// leverages above, which are what the account has already learned.
	atVenue map[domain.Symbol]domain.MarketSetting
}

func (f *fakeTrader) Markets(context.Context) (map[domain.Symbol]domain.Instrument, error) {
	return f.markets, f.marketsErr
}

func (f *fakeTrader) Positions(context.Context) ([]domain.Position, error) {
	return f.positions, f.positionsErr
}

func (f *fakeTrader) Place(_ context.Context, req domain.PlaceOrder) (domain.Order, []domain.Order, error) {
	f.placeSeen = append(f.placeSeen, req)
	return f.placed, f.placeLegs, f.placeErr
}

// canceledOrder is one withdrawal this trader was asked for. The trigger flag
// is worth recording: a conditional order is named as one on the cancel.
type canceledOrder struct {
	symbol       domain.Symbol
	venueOrderID string
	trigger      bool
}

func (f *fakeTrader) Cancel(_ context.Context, sym domain.Symbol, venueOrderID string,
	trigger bool) (domain.Order, error) {

	if f.cancelErr != nil {
		return domain.Order{}, f.cancelErr
	}
	f.canceled = append(f.canceled,
		canceledOrder{symbol: sym, venueOrderID: venueOrderID, trigger: trigger})
	return domain.Order{
		Symbol: sym, VenueOrderID: venueOrderID, Status: domain.StatusCanceled,
	}, nil
}

func (f *fakeTrader) OpenOrdersFor(context.Context, domain.Symbol) ([]domain.Order, error) {
	return nil, nil
}

func (f *fakeTrader) Order(_ context.Context, sym domain.Symbol, venueOrderID, clientOrderID string) (domain.Order, error) {
	if f.orderStatus.Status == "" {
		return domain.Order{}, errors.New("order not found")
	}
	return f.orderStatus, nil
}

func (f *fakeTrader) Protect(context.Context, domain.Protection) ([]domain.Order, error) {
	return nil, errors.New("not wanted here")
}

func (f *fakeTrader) AmendOrder(_ context.Context, a domain.OrderAmend) (domain.Order, error) {
	f.orderAmends = append(f.orderAmends, a)
	if f.amendHook != nil {
		f.amendHook()
	}
	return f.orderAmended, f.orderAmendErr
}

func (f *fakeTrader) AmendProtection(_ context.Context, a domain.BracketAmend) ([]domain.Order, error) {
	f.amended = append(f.amended, a)
	return f.amendLegs, f.amendErr
}

// Recorded rather than ignored, so a test can assert what the handler asked
// the venue for. No error path: the interesting failures here are the venue's
// own refusals, and those belong to the trader.
func (f *fakeTrader) SetMarginType(_ context.Context, sym domain.Symbol, mode string) error {
	if f.marginSet == nil {
		f.marginSet = map[domain.Symbol]string{}
	}
	f.marginSet[sym] = mode
	return f.marginErr
}

func (f *fakeTrader) MarginTypes(context.Context) (map[domain.Symbol]string, error) {
	return f.marginTypes, nil
}

func (f *fakeTrader) AdjustMargin(_ context.Context, sym domain.Symbol, delta float64) error {
	if f.marginMoveErr != nil {
		return f.marginMoveErr
	}
	f.marginMoved, f.marginSymbol = delta, sym
	return nil
}

func (f *fakeTrader) SetLeverage(_ context.Context, sym domain.Symbol, lev int) error {
	if f.leverageErr != nil {
		return f.leverageErr
	}
	if f.leverageSet == nil {
		f.leverageSet = map[domain.Symbol]int{}
	}
	f.leverageSet[sym] = lev
	return nil
}

// fakeAccount is one user's venue connection, without the venue.
type fakeAccount struct {
	trader   *fakeTrader
	snap     account.Snapshot
	leverage map[domain.Symbol]int
	tiers    map[domain.Symbol][]domain.LeverageTier
	touched  int

	// freshErr is what a read of the account answers when nothing keeps it
	// current; freshReads counts those reads.
	freshErr   error
	freshReads int

	// Entries the order path asked the account to protect.
	protected []store.OrderRow
	// Orders a tab's report asked the account to look at.
	observed []store.OrderRow
	// Orders the order path said it ended, a cancel it sent.
	settled []domain.Order
}

// Observe asks the venue, as account.Observe does, and records what was asked.
func (f *fakeAccount) Observe(ctx context.Context, row store.OrderRow) (domain.Order, error) {
	f.observed = append(f.observed, row)
	return f.trader.Order(ctx, row.Symbol, row.VenueOrderID, row.ClientOrderID)
}

// Settle records what the order path said it ended.
func (f *fakeAccount) Settle(o domain.Order) { f.settled = append(f.settled, o) }

func (f *fakeAccount) Trader() trading.Trader     { return f.trader }
func (f *fakeAccount) Snapshot() account.Snapshot { return f.snap }

// ProtectEntry records the entries the order path asked to protect.
func (f *fakeAccount) ProtectEntry(_ context.Context, row store.OrderRow) {
	f.protected = append(f.protected, row)
}

// Fresh is the snapshot, read again when the stream is not carrying it, as
// account.Fresh does.
func (f *fakeAccount) Fresh(context.Context, time.Duration) (account.Snapshot, error) {
	if f.snap.State.Stale || f.freshErr != nil {
		f.freshReads++
		if f.freshErr != nil {
			return account.Snapshot{}, f.freshErr
		}
	}
	return f.snap, nil
}
func (f *fakeAccount) Touch() { f.touched++ }

func (f *fakeAccount) LeverageLimits(context.Context) map[domain.Symbol]int {
	return f.leverage
}

func (f *fakeAccount) LeverageTiers(context.Context) map[domain.Symbol][]domain.LeverageTier {
	return f.tiers
}

// Straight through to the trader, which is what the real account does once its
// cache has expired. The caching itself belongs to account and is tested there.
func (f *fakeAccount) MarginTypes(ctx context.Context) map[domain.Symbol]string {
	modes, _ := f.trader.MarginTypes(ctx)
	return modes
}

func (f *fakeAccount) NoteMarginType(sym domain.Symbol, mode string) {
	if f.trader.marginTypes == nil {
		f.trader.marginTypes = map[domain.Symbol]string{}
	}
	f.trader.marginTypes[sym] = mode
}

func (f *fakeAccount) Leverages(context.Context) map[domain.Symbol]int {
	return f.trader.leverages
}

func (f *fakeAccount) NoteLeverage(sym domain.Symbol, lev int) {
	if f.trader.leverages == nil {
		f.trader.leverages = map[domain.Symbol]int{}
	}
	f.trader.leverages[sym] = lev
}

// Read off the venue and then known, the way the real account keeps it.
func (f *fakeAccount) MarketSetting(_ context.Context, sym domain.Symbol) (domain.MarketSetting, error) {
	s, ok := f.trader.atVenue[sym]
	if !ok {
		return domain.MarketSetting{}, errors.New("the venue does not list that market")
	}
	f.NoteMarginType(sym, s.MarginMode)
	f.NoteLeverage(sym, s.Leverage)
	return s, nil
}

// btcusdt is a market with round numbers, so a test that fails is failing about
// the branch it names rather than about arithmetic.
func btcusdt() domain.Instrument {
	return domain.Instrument{
		Symbol: "BTCUSDT", Base: "BTC", Quote: "USDT",
		TickSize: 0.1, StepSize: 0.001, MinNotional: 5, MaxLeverage: 100,
		PriceDp: 1,
	}
}

// desk is a server with accounts, an account behind them, and a price on the
// market: everything a place request needs to reach the ledger.
func desk(t *testing.T) (*Server, http.Handler, *fakeAccount) {
	t.Helper()
	s, h := wired(t)
	acct := &fakeAccount{
		trader: &fakeTrader{markets: map[domain.Symbol]domain.Instrument{"BTCUSDT": btcusdt()}},
		snap: account.Snapshot{
			Venue:   domain.Hyperliquid,
			Balance: domain.VenueBalance{Equity: 10000, Free: 10000},
		},
		leverage: map[domain.Symbol]int{"BTCUSDT": 100},
	}
	s.trading.Acquire = func(account.Key) (trading.Account, func(), error) { return acct, func() {}, nil }
	s.trading.Mark = func(domain.Venue, domain.Symbol) (float64, error) { return 50000, nil }
	return s, h, acct
}

// place sends one order and returns what came back.
func place(t *testing.T, h http.Handler, c caller, body any) *httptest.ResponseRecorder {
	t.Helper()
	raw, err := json.Marshal(body)
	if err != nil {
		t.Fatalf("encoding the request: %v", err)
	}
	r := localRequest("POST", "/api/orders", strings.NewReader(string(raw)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r.Header.Set("X-Forwarded-For", "198.51.100.7")
	if c.user != nil {
		r = asUser(r, *c.user)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// says checks the status and that the answer carries the sentence a person
// would read. Substring rather than equality: these strings name venues and
// symbols, and pinning a whole one would be pinning fmt.Sprintf.
func says(t *testing.T, rec *httptest.ResponseRecorder, code int, phrase string) {
	t.Helper()
	if rec.Code != code {
		t.Errorf("status = %d, want %d (body %s)", rec.Code, code, rec.Body.String())
	}
	if phrase == "" {
		return
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("answer was not JSON: %q", rec.Body.String())
	}
	msg, _ := body["error"].(string)
	if !strings.Contains(msg, phrase) {
		t.Errorf("error = %q, want it to mention %q", msg, phrase)
	}
}

// ticket is a well-formed request, for the tests that are about something else.
func ticket() map[string]any {
	return map[string]any{
		"venue": "hyperliquid", "symbol": "BTCUSDT", "side": "buy", "type": "market",
		"notional": 100.0, "leverage": 5, "coid": "0123456789abcdef0123456789ab0001",
	}
}

// --- the branches ------------------------------------------------------------

func TestPlaceOrderRefusesARequestWithNoAccount(t *testing.T) {
	_, h, _ := desk(t)
	says(t, place(t, h, anonymous, ticket()), http.StatusUnauthorized, "The terminal's account is not available.")
}

// Counted before anything else the handler does, so a runaway tab is stopped at
// the door rather than after it has opened a credential and called a venue.
func TestPlaceOrderIsRateLimitedPerAccount(t *testing.T) {
	s, h, _ := desk(t)
	s.orderRate = ratelimit.New(2, time.Minute)
	for i := 0; i < 2; i++ {
		if rec := place(t, h, member, ticket()); rec.Code == http.StatusTooManyRequests {
			t.Fatalf("order %d was limited, want the first two admitted", i+1)
		}
	}
	rec := place(t, h, member, ticket())
	says(t, rec, http.StatusTooManyRequests, "too many orders")
	if rec.Header().Get("Retry-After") == "" {
		t.Error("a limited order carries no Retry-After, so the tab cannot know when to try again")
	}
}

func TestPlaceOrderRefusesABodyItCannotRead(t *testing.T) {
	_, h, _ := desk(t)
	r := localRequest("POST", "/api/orders", strings.NewReader("{not json"))
	r.Header.Set("Origin", "http://localhost:5175")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	says(t, rec, http.StatusBadRequest, "could not read that order")
}

func TestPlaceOrderRefusesAnUnknownVenue(t *testing.T) {
	_, h, _ := desk(t)
	req := ticket()
	req["venue"] = "kraken"
	says(t, place(t, h, member, req), http.StatusBadRequest, "kraken")
}

func TestPlaceOrderRefusesAnUnknownSide(t *testing.T) {
	_, h, _ := desk(t)
	req := ticket()
	req["side"] = "sideways"
	says(t, place(t, h, member, req), http.StatusBadRequest, "side")
}

func TestPlaceOrderRefusesAnAccountItCannotOpen(t *testing.T) {
	s, h, _ := desk(t)
	s.trading.Acquire = func(account.Key) (trading.Account, func(), error) {
		return nil, nil, errors.New("no verified hyperliquid key on this account")
	}
	says(t, place(t, h, member, ticket()), http.StatusBadRequest, "no verified hyperliquid key")
}

func TestPlaceOrderAnswers502WhenTheVenueWillNotListItsMarkets(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.marketsErr = errors.New("hyperliquid did not answer")
	says(t, place(t, h, member, ticket()), http.StatusBadGateway, "did not answer")
}

func TestPlaceOrderRefusesASymbolTheVenueDoesNotList(t *testing.T) {
	_, h, _ := desk(t)
	req := ticket()
	req["symbol"] = "NOTACOIN"
	says(t, place(t, h, member, req), http.StatusBadRequest, "does not list")
}

// Sizing against a market this daemon has not heard from is the failure the
// README calls out by name. 409 rather than 400 is deliberate: nothing is wrong
// with the request, the terminal is simply not in a position to price it.
func TestPlaceOrderRefusesAMarketWithNoLivePrice(t *testing.T) {
	s, h, _ := desk(t)
	s.trading.Mark = func(domain.Venue, domain.Symbol) (float64, error) {
		return 0, errors.New("there is no live price for BTCUSDT on hyperliquid yet")
	}
	says(t, place(t, h, member, ticket()), http.StatusConflict, "no live price")
}

// An account that cannot be read has a last-known balance at best, and an
// order sized against it is arithmetic on a guess.
func TestPlaceOrderRefusesAnAccountThatCannotBeRead(t *testing.T) {
	_, h, acct := desk(t)
	acct.snap.State.Stale = true
	acct.freshErr = errors.New("the venue did not answer")
	says(t, place(t, h, member, ticket()), http.StatusConflict, "interrupted")
}

// A stream that went quiet is not a reason to refuse an order when the
// account can simply be read: the balance and positions are read now and the
// order goes in. Refusing here left a trader unable to act exactly when the
// stream had a hiccup.
func TestPlaceOrderReadsAnAccountWhoseStreamWentQuiet(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)
	acct.snap.State.Stale = true
	w := place(t, h, member, ticket())
	if w.Code != http.StatusOK {
		t.Fatalf("status %d %s, want the order placed after a fresh read", w.Code, w.Body.String())
	}
	if acct.freshReads == 0 {
		t.Error("the account was not read before sizing the order")
	}
}

// An exit is never refused by that rule. A market with something on it is
// exactly the market somebody may need to get out of.
func TestAnExitIsNotRefusedByABusyMarket(t *testing.T) {
	_, h, acct := desk(t)
	acct.snap.Positions = []domain.Position{{Symbol: "BTCUSDT", Qty: 0.5, Side: domain.Buy}}
	req := ticket()
	req["reduce_only"] = true
	req["qty"] = 0.5
	delete(req, "notional")
	// It gets as far as the ledger, which on this bare server is nil and
	// answers 500 through withRecover. That is the proof it wanted: the busy
	// rule did not stop it, and nothing before the ledger did either.
	rec := place(t, h, member, req)
	if rec.Code == http.StatusConflict {
		t.Errorf("a reduce-only order was refused as busy: %s", rec.Body.String())
	}
	if rec.Code != http.StatusInternalServerError {
		t.Errorf("status = %d, want it to have reached the ledger (body %s)", rec.Code, rec.Body.String())
	}
}

// Every number is re-derived against the venue's own tick, step and minimum
// notional, and trade.Validate is what says no. Two of its rules, because they
// fail differently and a caller needs to be told which one it was.

// One step of a fifty-thousand-dollar coin is worth 50, over the market's 5
// dollar minimum, so 50 is the smallest order and the number both of these are
// told. A dollar used to hear "rounds to zero", and ten dollars used to hear 5.
func TestPlaceOrderNamesTheSmallestOrderValue(t *testing.T) {
	for _, n := range []float64{1, 10} {
		_, h, _ := desk(t)
		req := ticket()
		req["notional"] = n
		says(t, place(t, h, member, req), http.StatusBadRequest, "cannot be less than 50 USDT")
	}
}

// The venue's ladder reaches the order path. A hundred dollars at 5x is well
// inside the balance, and over the 80 this ladder allows at that multiplier.
func TestPlaceOrderRefusesAPositionOverTheVenueCeiling(t *testing.T) {
	_, h, acct := desk(t)
	acct.tiers = map[domain.Symbol][]domain.LeverageTier{
		"BTCUSDT": {{MaxNotional: 80, MaxLeverage: 100}},
	}
	says(t, place(t, h, member, ticket()), http.StatusBadRequest, "At 5x the largest position on this market is 80 USDT.")
}

// Above the step and still under what the venue will accept.
func TestPlaceOrderRefusesAnOrderUnderTheVenueMinimum(t *testing.T) {
	s, h, _ := desk(t)
	// A cheaper coin, so four dollars is a size the step allows and the
	// minimum notional is the only thing left to refuse it.
	s.trading.Mark = func(domain.Venue, domain.Symbol) (float64, error) { return 1000, nil }
	req := ticket()
	req["notional"] = 4.0 // the market's minimum is 5
	says(t, place(t, h, member, req), http.StatusBadRequest, "cannot be less than 5 USDT")
}

// --- past the ledger ---------------------------------------------------------
//
// Everything above stops before the row is written. These are the rest: what
// this handler does about a duplicate, a rejection, a timeout, and the
// protective legs, which is where the decisions that cost money live.

// deskWithLedger is desk plus somewhere to write the order down.
func deskWithLedger(t *testing.T) (*Server, http.Handler, *fakeAccount, *fakeLedger) {
	t.Helper()
	s, h, acct := desk(t)
	led := newFakeLedger()
	s.trading.Ledger = led
	acct.trader.placed = domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Buy,
		Type: domain.Market, Qty: 0.002, VenueOrderID: "V-1",
		Status: domain.StatusFilled,
	}
	return s, h, acct, led
}

// The row exists before the venue is called, so a retry collides with it rather
// than opening a second position. A double click is the ordinary case.
func TestTheSameOrderTwiceIsSentOnce(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)

	first := place(t, h, member, ticket())
	if first.Code != http.StatusOK {
		t.Fatalf("the first order was not accepted: %d %s", first.Code, first.Body.String())
	}

	second := place(t, h, member, ticket())
	if second.Code != http.StatusOK {
		t.Fatalf("the second order answered %d, want 200 with the first one's answer", second.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(second.Body.Bytes(), &body); err != nil {
		t.Fatalf("answer was not JSON: %q", second.Body.String())
	}
	if dup, _ := body["duplicate"].(bool); !dup {
		t.Errorf("the second answer is not marked duplicate: %s", second.Body.String())
	}
	if len(acct.trader.placeSeen) != 1 {
		t.Errorf("the venue was asked %d times, want 1", len(acct.trader.placeSeen))
	}
}

func TestAnOrderTheLedgerWillNotTakeIsNotSent(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	led.claimErr = errors.New("the database is not there")
	says(t, place(t, h, member, ticket()), http.StatusInternalServerError, "That order could not be saved.")
	if len(acct.trader.placeSeen) != 0 {
		t.Error("the venue was called even though the order could not be written down")
	}
}

// A venue that says no is a rejection, and the row says so.
func TestARejectedOrderIsRecordedAsRejected(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placeErr = errors.New("margin is insufficient")
	says(t, place(t, h, member, ticket()), http.StatusBadGateway, "margin is insufficient")
	if got := led.lastFailure(); got != domain.StatusRejected {
		t.Errorf("recorded status = %q, want %q", got, domain.StatusRejected)
	}
}

// An order the trader turned down itself, before sending anything, is the
// request's fault: 400 with its words, not a 502 that reads as the venue
// failing. A stop entry on Propr, which has none, came back as 502 (seen live,
// 2026-12-01); amending already answered a decline this way.
func TestADeclinedOrderIsTheRequestsFault(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placeErr = exchange.Declined{Msg: "this venue has no stop entries"}
	says(t, place(t, h, member, ticket()), http.StatusBadRequest, "this venue has no stop entries")
	if got := led.lastFailure(); got != domain.StatusRejected {
		t.Errorf("recorded status = %q, want %q", got, domain.StatusRejected)
	}
}

// A timeout is not a rejection. The order may well be resting on the book, so
// it is recorded as unknown and left for the reconciler, retrying it is how
// one intended position becomes two.
func TestATimedOutOrderIsRecordedAsUnknownRatherThanRejected(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placeErr = context.DeadlineExceeded
	rec := place(t, h, member, ticket())
	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502 (body %s)", rec.Code, rec.Body.String())
	}
	if got := led.lastFailure(); got != domain.StatusUnknown {
		t.Errorf("recorded status = %q, want %q, a timeout must never be resent", got, domain.StatusUnknown)
	}
	var body map[string]any
	_ = json.Unmarshal(rec.Body.Bytes(), &body)
	if got, _ := body["status"].(string); got != string(domain.StatusUnknown) {
		t.Errorf("the tab was told %q, want %q", got, domain.StatusUnknown)
	}
}

// A venue that answers with words rather than an error type is read the same
// way: "did not answer" is a timeout however it arrived.
func TestAVenueThatDidNotAnswerIsAlsoUnknown(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placeErr = errors.New("hyperliquid did not answer in time")
	place(t, h, member, ticket())
	if got := led.lastFailure(); got != domain.StatusUnknown {
		t.Errorf("recorded status = %q, want %q", got, domain.StatusUnknown)
	}
}

// Where no legs came back, the levels belong to the entry row, because that is
// the only place this side can read them back.
func TestLevelsAreRecordedOnTheEntryWhenNoLegsCameBack(t *testing.T) {
	_, h, _, led := deskWithLedger(t)
	req := ticket()
	req["tp"] = 55000.0
	req["sl"] = 45000.0
	rec := place(t, h, member, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}
	if len(led.levels) != 1 {
		t.Fatalf("levels recorded on %d rows, want 1", len(led.levels))
	}
	for _, lv := range led.levels {
		if lv[0] != 55000 || lv[1] != 45000 {
			t.Errorf("levels = %v, want [55000 45000]", lv)
		}
	}
}

// Where the venue needed them as separate orders, they are child rows instead
// and the entry carries none, the same fact, recorded where that venue keeps
// it.
func TestLegsAreRecordedAsTheirOwnRows(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placeLegs = []domain.Order{
		{Purpose: domain.PurposeTP, Side: domain.Sell, Type: domain.Stop,
			TriggerPrice: 55000, VenueOrderID: "V-TP", Status: domain.StatusOpen},
		{Purpose: domain.PurposeSL, Side: domain.Sell, Type: domain.Stop,
			TriggerPrice: 45000, VenueOrderID: "V-SL", Status: domain.StatusOpen},
	}
	req := ticket()
	req["tp"] = 55000.0
	req["sl"] = 45000.0
	rec := place(t, h, member, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d, want 200 (body %s)", rec.Code, rec.Body.String())
	}
	if len(led.claimed) != 3 {
		t.Fatalf("%d rows claimed, want 3: the entry and its two legs", len(led.claimed))
	}
	if len(led.levels) != 0 {
		t.Error("levels were written on the entry as well as claimed as legs, which records them twice")
	}
	for _, row := range led.claimed[1:] {
		if row.ParentID == nil {
			t.Errorf("leg %s has no parent, so nothing joins it to its entry", row.ClientOrderID)
		}
		if !row.ReduceOnly {
			t.Errorf("leg %s is not reduce-only, so it could open rather than close", row.ClientOrderID)
		}
	}
}

// The account is about to change and somebody is watching it.
func TestPlacingAnOrderWakesTheReconciler(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)
	place(t, h, member, ticket())
	if acct.touched == 0 {
		t.Error("the account was not touched, so the tab waits for the idle interval to see its own order")
	}
}

// --- what a refusal answers with -----------------------------------------------

// The plain case: a status and a sentence, which is most of them.
func TestARefusalAnswersItsOwnStatus(t *testing.T) {
	s, _ := wired(t)
	rec := httptest.NewRecorder()
	s.answer(rec, refusal.New(refusal.Conflict, "the venue is out of touch"))
	says(t, rec, http.StatusConflict, "the venue is out of touch")
}

// A venue rejection says more than a sentence. The tab that sent the order
// needs its fate and the id it went out with, so it can reconcile without
// waiting for a reload.
func TestAVenueRejectionCarriesTheFateAndTheId(t *testing.T) {
	s, _ := wired(t)
	rec := httptest.NewRecorder()
	s.answer(rec, refusal.Error{
		Kind: refusal.Upstream, Msg: "margin is insufficient",
		Extra: map[string]any{"status": domain.StatusUnknown, "coid": "0123456789abcdef0123456789ab0001"},
	})

	if rec.Code != http.StatusBadGateway {
		t.Fatalf("status = %d, want 502", rec.Code)
	}
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("not JSON: %q", rec.Body.String())
	}
	if body["error"] != "margin is insufficient" {
		t.Errorf("error = %v", body["error"])
	}
	if body["status"] != string(domain.StatusUnknown) {
		t.Errorf("status = %v, want unknown, a tab must not retry this one", body["status"])
	}
	if body["coid"] != "0123456789abcdef0123456789ab0001" {
		t.Errorf("coid = %v", body["coid"])
	}
}

// An error nobody classified is a bug rather than a decision, and inventing a
// status for it would be inventing a meaning. 500, and a log line so it is
// noticed.
func TestAnUnclassifiedErrorIs500RatherThanAGuess(t *testing.T) {
	s, _ := wired(t)
	rec := httptest.NewRecorder()
	s.answer(rec, errors.New("something nobody wrote a status for"))
	says(t, rec, http.StatusInternalServerError, "Something went wrong on our side.")

	// And the original is not shown: it was not written for anybody to read.
	if strings.Contains(rec.Body.String(), "nobody wrote") {
		t.Error("an unclassified error was quoted to the caller")
	}
}

// The per-market margin type, read and written.
//
// Per market rather than per account because that is the only scope the venue
// gives it: there is no account-wide cross-or-isolated value to show, which is
// why this setting sits in the ticket beside leverage and not in the exchange
// dialog beside the key. The read is what puts the true word on screen, and a
// control that displays the wrong state is worse than no control, because the
// press that looks like a no-op is the one that changes the market.
func TestMarginTypeIsReadAndSetPerMarket(t *testing.T) {
	s, h, acct := desk(t)
	acct.trader.marginTypes = map[domain.Symbol]string{
		"BTCUSDT": domain.MarginCross,
		"BTCUSDC": domain.MarginIsolated,
	}
	acct.trader.leverages = map[domain.Symbol]int{"BTCUSDT": 20, "BTCUSDC": 5}
	_ = s

	r := localRequest("GET", "/api/margin-types?venue=hyperliquid", nil)
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusOK {
		t.Fatalf("read answered %d: %s", rec.Code, rec.Body.String())
	}
	var got struct {
		Modes     map[string]string `json:"modes"`
		Leverages map[string]int    `json:"leverages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("answer was not JSON: %q", rec.Body.String())
	}
	if got.Modes["BTCUSDT"] != "cross" || got.Modes["BTCUSDC"] != "isolated" {
		t.Fatalf("modes = %+v", got.Modes)
	}
	// Leverage in the same answer, per market, because that is how the venue
	// keeps it: two pairs, two different multipliers.
	if got.Leverages["BTCUSDT"] != 20 || got.Leverages["BTCUSDC"] != 5 {
		t.Fatalf("leverages = %+v", got.Leverages)
	}

	// And the write reaches the venue for that market alone.
	body, _ := json.Marshal(map[string]any{
		"venue": "hyperliquid", "symbol": "BTCUSDT", "mode": "isolated",
	})
	w := localRequest("POST", "/api/margin-type", strings.NewReader(string(body)))
	w.Header.Set("Origin", "http://localhost:5175")
	w.Header.Set("Content-Type", "application/json")
	w = asUser(w, *member.user)
	rec2 := httptest.NewRecorder()
	h.ServeHTTP(rec2, w)
	if rec2.Code != http.StatusOK {
		t.Fatalf("write answered %d: %s", rec2.Code, rec2.Body.String())
	}
	if acct.trader.marginSet["BTCUSDT"] != domain.MarginIsolated {
		t.Fatalf("the venue was asked for %q", acct.trader.marginSet["BTCUSDT"])
	}
	// Recorded locally too, or the control goes on showing "cross" until the
	// cache expires and the press reads as a no-op.
	if acct.trader.marginTypes["BTCUSDT"] != domain.MarginIsolated {
		t.Fatalf("the new mode was not noted: %+v", acct.trader.marginTypes)
	}
}

// The market being charted is read even with nothing open on it.
//
// What the account knows about a market's setup it learned from a position,
// so a market with none had no mode and no leverage. The margin mode control
// is not drawn without a mode, and Hyperliquid changes the mode only while
// nothing is open, so on the live account a cross market could never be made
// isolated from here: hidden while flat, refused once there was a position.
func TestMarginTypesReadTheChartedMarketWithNothingOpen(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.atVenue = map[domain.Symbol]domain.MarketSetting{
		"BTCUSDT": {MarginMode: domain.MarginCross, Leverage: 20},
	}

	r := localRequest("GET", "/api/margin-types?venue=hyperliquid&symbol=BTCUSDT", nil)
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusOK {
		t.Fatalf("read answered %d: %s", rec.Code, rec.Body.String())
	}
	var got struct {
		Modes     map[string]string `json:"modes"`
		Leverages map[string]int    `json:"leverages"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatalf("answer was not JSON: %q", rec.Body.String())
	}
	if got.Modes["BTCUSDT"] != domain.MarginCross || got.Leverages["BTCUSDT"] != 20 {
		t.Fatalf("modes %+v leverages %+v: want BTCUSDT cross at 20x", got.Modes, got.Leverages)
	}
}

// A market the venue cannot say anything about leaves the answer as it was,
// rather than failing the read for every other market in it.
func TestMarginTypesSurviveAMarketThatCannotBeRead(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.marginTypes = map[domain.Symbol]string{"BTCUSDT": domain.MarginCross}

	r := localRequest("GET", "/api/margin-types?venue=hyperliquid&symbol=NOPEUSDT", nil)
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), `"BTCUSDT":"cross"`) {
		t.Fatalf("answered %d: %s", rec.Code, rec.Body.String())
	}
}

// A mode neither venue nor terminal knows never reaches the exchange.
func TestMarginTypeRefusesAnUnknownMode(t *testing.T) {
	_, h, acct := desk(t)

	body, _ := json.Marshal(map[string]any{
		"venue": "hyperliquid", "symbol": "BTCUSDT", "mode": "portfolio",
	})
	r := localRequest("POST", "/api/margin-type", strings.NewReader(string(body)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)

	says(t, rec, http.StatusBadRequest, "Cross or Isolated")
	if len(acct.trader.marginSet) != 0 {
		t.Fatalf("the venue was asked anyway: %+v", acct.trader.marginSet)
	}
}

// The venue refuses the change while that market has something open, and the
// refusal is the user's to act on rather than a fault here.
func TestMarginTypeAnswers409WhenTheVenueRefuses(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.marginErr = errors.New("Hyperliquid will not change margin type while anything is open")

	body, _ := json.Marshal(map[string]any{
		"venue": "hyperliquid", "symbol": "BTCUSDT", "mode": "isolated",
	})
	r := localRequest("POST", "/api/margin-type", strings.NewReader(string(body)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)

	says(t, rec, http.StatusConflict, "will not change margin type")
}

// setLeverage posts one leverage change and returns what came back.
func setLeverage(t *testing.T, h http.Handler, body map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	raw, _ := json.Marshal(body)
	r := localRequest("POST", "/api/leverage", strings.NewReader(string(raw)))
	r.Header.Set("Origin", "http://localhost:5175")
	r.Header.Set("Content-Type", "application/json")
	r = asUser(r, *member.user)
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, r)
	return rec
}

// Leverage is set per market, and the change reaches the venue for that market
// alone and is noted at once.
func TestLeverageIsSetPerMarket(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.leverages = map[domain.Symbol]int{"BTCUSDT": 20, "BTCUSDC": 5}

	rec := setLeverage(t, h, map[string]any{"venue": "hyperliquid", "symbol": "BTCUSDT", "leverage": 50})
	if rec.Code != http.StatusOK {
		t.Fatalf("write answered %d: %s", rec.Code, rec.Body.String())
	}
	if len(acct.trader.leverageSet) != 1 || acct.trader.leverageSet["BTCUSDT"] != 50 {
		t.Fatalf("the venue was asked for %+v", acct.trader.leverageSet)
	}
	if acct.trader.leverages["BTCUSDT"] != 50 || acct.trader.leverages["BTCUSDC"] != 5 {
		t.Fatalf("leverages after = %+v, want BTCUSDT at 50 and BTCUSDC untouched", acct.trader.leverages)
	}
}

// Over the market's ceiling never reaches the venue, and nor does nothing.
func TestLeverageRefusesWhatTheMarketDoesNotAllow(t *testing.T) {
	_, h, acct := desk(t) // desk's ceiling on BTCUSDT is 100x

	says(t, setLeverage(t, h, map[string]any{"venue": "hyperliquid", "symbol": "BTCUSDT", "leverage": 150}),
		http.StatusBadRequest, "the most BTCUSDT allows is 100x")
	says(t, setLeverage(t, h, map[string]any{"venue": "hyperliquid", "symbol": "BTCUSDT", "leverage": 0}),
		http.StatusBadRequest, "at least 1x")
	if len(acct.trader.leverageSet) != 0 {
		t.Fatalf("the venue was asked anyway: %+v", acct.trader.leverageSet)
	}
}

// A change the venue refuses is the user's to act on, with the venue's words.
func TestLeverageAnswers409WhenTheVenueRefuses(t *testing.T) {
	_, h, acct := desk(t)
	acct.trader.leverageErr = errors.New("hyperliquid would not set BTCUSDT to 2x: Margin is insufficient.")

	says(t, setLeverage(t, h, map[string]any{"venue": "hyperliquid", "symbol": "BTCUSDT", "leverage": 2}),
		http.StatusConflict, "Margin is insufficient")
}

// An entry that filled on arrival with its levels still a plan, a limit that
// crossed the book, has its bracket placed by the order path itself. Left to
// the stream, an account no tab watches waited for the next reconcile pass
// with the position open and no stop.
func TestAnEntryThatFilledOnArrivalIsProtectedAtOnce(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)
	acct.trader.placed.Type = domain.Limit
	req := ticket()
	req["type"] = "limit"
	req["price"] = 50000.0
	req["tp"] = 55000.0
	req["sl"] = 45000.0
	if rec := place(t, h, member, req); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s)", rec.Code, rec.Body.String())
	}
	if len(acct.protected) != 1 {
		t.Fatalf("asked to protect %d entries, want the one that filled", len(acct.protected))
	}
	got := acct.protected[0]
	if got.TakeProfit != 55000 || got.StopLoss != 45000 || got.VenueOrderID != "V-1" {
		t.Errorf("protected %+v, want the entry with its levels and venue id", got)
	}
}

// An entry that filled on arrival has its fill written to the ledger by the
// place itself. The daemon's socket used to write it; without one the row read
// filled with nothing filled, live on 2026-11-24, and the net under every
// bracket, which looks for a fill, would never have looked at it again.
func TestAnEntryThatFilledOnArrivalRecordsItsFill(t *testing.T) {
	_, h, acct, led := deskWithLedger(t)
	acct.trader.placed.FilledQty = 0.002
	acct.trader.placed.AvgPrice = 49990
	if rec := place(t, h, member, ticket()); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s)", rec.Code, rec.Body.String())
	}
	led.mu.Lock()
	defer led.mu.Unlock()
	if len(led.updates) != 1 || led.updates[0].FilledQty != 0.002 || led.updates[0].VenueOrderID != "V-1" ||
		led.updates[0].ClientOrderID == "" {
		t.Errorf("ledger updates %+v, want the fill on the entry", led.updates)
	}
}

// A resting entry is not protected yet: there is no position to close.
func TestARestingEntryIsLeftForItsFill(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)
	acct.trader.placed.Type = domain.Limit
	acct.trader.placed.Status = domain.StatusOpen
	req := ticket()
	req["type"] = "limit"
	req["price"] = 49000.0
	req["tp"] = 55000.0
	req["sl"] = 45000.0
	if rec := place(t, h, member, req); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s)", rec.Code, rec.Body.String())
	}
	if len(acct.protected) != 0 {
		t.Errorf("a resting entry was protected %d times before it filled", len(acct.protected))
	}
}

// An entry whose legs came back with it is already protected; asking again
// would only spend requests.
func TestAnEntryWhoseLegsCameBackIsNotProtectedAgain(t *testing.T) {
	_, h, acct, _ := deskWithLedger(t)
	acct.trader.placeLegs = []domain.Order{
		{Purpose: domain.PurposeTP, Side: domain.Sell, Type: domain.Stop, TriggerPrice: 55000, VenueOrderID: "V-TP", Status: domain.StatusOpen},
	}
	req := ticket()
	req["tp"] = 55000.0
	if rec := place(t, h, member, req); rec.Code != http.StatusOK {
		t.Fatalf("status = %d (body %s)", rec.Code, rec.Body.String())
	}
	if len(acct.protected) != 0 {
		t.Errorf("an entry with its legs was protected again %d times", len(acct.protected))
	}
}
