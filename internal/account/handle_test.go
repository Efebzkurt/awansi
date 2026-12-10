package account

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// What an event off the private stream does to an account.
//
// handle() is where an order's lifecycle is decided: it writes to the ledger,
// then changes the in-memory read model every tab draws from, then publishes.
// account.go is 998 lines and none of it had a test, because the only way in
// was a Postgres. ledger.go is the seam; these are the assertions.
//
// Characterization tests, written before Phase 2 pulls this type apart.

// recordingLedger is the order record, in maps, remembering what it was asked.
type recordingLedger struct {
	mu sync.Mutex

	rows map[string]store.OrderRow // by venue order id

	// A fill is fresh the first time and not afterwards, which is the property
	// the real one provides through a unique constraint.
	fills map[string]bool

	updates []domain.Order
	failed  []uuid.UUID
	creds   []string

	// What the two listing calls answer. Nil unless a test says otherwise,
	// which is what every test that predates them expects.
	live    []store.OrderRow
	recent  []store.OrderRow
	liveErr error

	updateErr error
	fillErr   error

	// The bracket claims and the protective legs written as child rows.
	protectedIDs map[uuid.UUID]bool
	released     int
	claimed      []store.OrderRow
}

func newRecordingLedger() *recordingLedger {
	return &recordingLedger{
		rows:  map[string]store.OrderRow{},
		fills: map[string]bool{},
	}
}

func (l *recordingLedger) ApplyOrderUpdate(_ context.Context, _ uuid.UUID, o domain.Order, _ any) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.updateErr != nil {
		return l.updateErr
	}
	l.updates = append(l.updates, o)
	return nil
}

func (l *recordingLedger) RecordFill(_ context.Context, _ uuid.UUID, f domain.Fill) (bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.fillErr != nil {
		return false, l.fillErr
	}
	key := f.VenueOrderID + ":" + f.VenueTradeID
	if l.fills[key] {
		return false, nil
	}
	l.fills[key] = true
	return true, nil
}

func (l *recordingLedger) OrderByVenueID(_ context.Context, _ uuid.UUID, _ domain.Venue, venueOrderID string) (store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	row, ok := l.rows[venueOrderID]
	if !ok {
		return store.OrderRow{}, errors.New("no such order")
	}
	return row, nil
}

func (l *recordingLedger) MarkOrderFailed(_ context.Context, id uuid.UUID, _ domain.OrderStatus, _ string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.failed = append(l.failed, id)
	return nil
}

func (l *recordingLedger) SetCredentialStatus(_ context.Context, _ uuid.UUID, _ domain.Venue, status, _ string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.creds = append(l.creds, status)
	return nil
}

func (l *recordingLedger) LiveOrders(context.Context, uuid.UUID) ([]store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.live, l.liveErr
}

func (l *recordingLedger) RecentOrders(context.Context, uuid.UUID, domain.Venue, int) ([]store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.recent, nil
}

func (l *recordingLedger) LastFillMS(context.Context, uuid.UUID, domain.Venue) (int64, error) {
	return 0, nil
}

func (l *recordingLedger) OrderByClientID(_ context.Context, _ uuid.UUID, _ domain.Venue, coid string) (store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, r := range l.rows {
		if r.ClientOrderID == coid && coid != "" {
			return r, nil
		}
	}
	return store.OrderRow{}, store.ErrNoOrder
}

func (l *recordingLedger) ClaimOrder(_ context.Context, o store.OrderRow) (store.OrderRow, bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.claimed = append(l.claimed, o)
	return o, true, nil
}

// ClaimProtection is the ledger's one-winner rule, shared by every account
// built over the same ledger, which is what makes it hold across processes.
func (l *recordingLedger) ClaimProtection(_ context.Context, id uuid.UUID) (bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.protectedIDs == nil {
		l.protectedIDs = map[uuid.UUID]bool{}
	}
	if l.protectedIDs[id] {
		return false, nil
	}
	l.protectedIDs[id] = true
	return true, nil
}

func (l *recordingLedger) ReleaseProtection(_ context.Context, id uuid.UUID) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.protectedIDs, id)
	l.released++
	return nil
}

func (l *recordingLedger) UnprotectedEntries(context.Context, uuid.UUID, domain.Venue) ([]store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	var out []store.OrderRow
	for _, r := range l.rows {
		if r.Purpose == domain.PurposeEntry && !r.ReduceOnly && r.FilledQty > 0 &&
			(r.TakeProfit > 0 || r.StopLoss > 0) && !l.protectedIDs[r.ID] {
			out = append(out, r)
		}
	}
	return out, nil
}

func (l *recordingLedger) recorded() []domain.Order {
	l.mu.Lock()
	defer l.mu.Unlock()
	return append([]domain.Order(nil), l.updates...)
}

// standing is an account with a ledger and no venue behind it.
//
// The trader is nil on purpose. Every test here stays on the paths that do not
// reach it, an entry with no bracket on file never asks a venue anything,
// and a panic would say plainly that a test wandered onto the placing path,
// which needs an exchange and belongs somewhere else.
func standing(t *testing.T) (*Account, *recordingLedger) {
	t.Helper()
	led := newRecordingLedger()
	a := newAccount(
		Key{UserID: uuid.New(), Venue: domain.Hyperliquid},
		nil, led,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
	)
	return a, led
}

// liveOrder finds one order in a snapshot by whichever id it is keyed under.
func liveOrder(s Snapshot, id string) (domain.Order, bool) {
	for _, o := range s.Orders {
		if o.VenueOrderID == id || o.ClientOrderID == id {
			return o, true
		}
	}
	return domain.Order{}, false
}

func order(over domain.Order) domain.Order {
	base := domain.Order{
		Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Side: domain.Buy,
		Type: domain.Limit, Price: 50000, Qty: 0.01,
		Status: domain.StatusOpen, Purpose: domain.PurposeEntry,
		VenueOrderID: "V-1", ClientOrderID: "C-1",
	}
	if over.VenueOrderID != "" {
		base.VenueOrderID = over.VenueOrderID
	}
	if over.ClientOrderID != "" {
		base.ClientOrderID = over.ClientOrderID
	}
	if over.Status != "" {
		base.Status = over.Status
	}
	if over.Purpose != "" {
		base.Purpose = over.Purpose
	}
	base.ReduceOnly = over.ReduceOnly
	return base
}

// --- persist, then remember, then publish ------------------------------------

func TestAnOrderUpdateIsWrittenDownBeforeItIsRemembered(t *testing.T) {
	a, led := standing(t)
	o := order(domain.Order{})

	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})

	if got := led.recorded(); len(got) != 1 || got[0].VenueOrderID != "V-1" {
		t.Fatalf("ledger recorded %+v, want the one order", got)
	}
	if _, ok := liveOrder(a.Snapshot(), "V-1"); !ok {
		t.Error("the order is not in the snapshot every tab draws from")
	}
}

// An order the venue is done with leaves the live set. It stays in the ledger,
// which is where history is read from.
func TestAFinishedOrderIsForgottenFromTheLiveSet(t *testing.T) {
	for _, status := range []domain.OrderStatus{
		domain.StatusFilled, domain.StatusCanceled, domain.StatusRejected, domain.StatusExpired,
	} {
		t.Run(string(status), func(t *testing.T) {
			a, _ := standing(t)

			open := order(domain.Order{})
			a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &open})
			if _, ok := liveOrder(a.Snapshot(), "V-1"); !ok {
				t.Fatal("the open order was never remembered")
			}

			done := order(domain.Order{Status: status})
			a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &done})
			if _, ok := liveOrder(a.Snapshot(), "V-1"); ok {
				t.Errorf("a %s order is still in the live set", status)
			}
		})
	}
}

// Orders placed in the exchange's own app arrive here with the venue's id and
// nothing of ours. They are still this person's orders on this person's key.
func TestAnOrderWithNoVenueIdIsKeyedByOurs(t *testing.T) {
	a, _ := standing(t)
	o := order(domain.Order{})
	o.VenueOrderID = ""
	o.ClientOrderID = "C-9"

	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})

	if _, ok := liveOrder(a.Snapshot(), "C-9"); !ok {
		t.Error("an order with only our own id was dropped")
	}
}

// A ledger that will not take the update must not stop the tab being told: the
// screen is the thing somebody is looking at, and a write that failed is a
// reason to log rather than to go quiet.
func TestATabIsStillToldWhenTheLedgerRefusesTheUpdate(t *testing.T) {
	a, led := standing(t)
	led.updateErr = errors.New("the database is not there")

	ch, stop := a.Subscribe(8)
	defer stop()

	o := order(domain.Order{})
	go a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})

	select {
	case e := <-ch:
		if e.Kind != domain.AccountOrder {
			t.Errorf("published %q, want an order", e.Kind)
		}
	case <-time.After(time.Second):
		t.Error("nothing was published, so the tab shows a stale order because a write failed")
	}
}

// --- fills -------------------------------------------------------------------

// A fill already on file is one the repair refetched. Recording it is
// idempotent; announcing it again would put a duplicate on screen.
//
// The fill deliberately carries no venue order id. That is the first thing
// protectFromFill checks, so this stays off the deferred-bracket path, which
// asks the venue whether it carries brackets inline and therefore needs a real
// trader. What that path does is worth pinning too and is not pinned here.
func TestAFillIsAnnouncedOnceHoweverManyTimesItArrives(t *testing.T) {
	a, _ := standing(t)
	ch, stop := a.Subscribe(8)
	defer stop()

	f := domain.Fill{Venue: domain.Hyperliquid, Symbol: "BTCUSDT", VenueTradeID: "T-1", Qty: 0.01, Price: 50000}
	go func() {
		a.handle(domain.AccountEvent{Kind: domain.AccountFill, Fill: &f})
		a.handle(domain.AccountEvent{Kind: domain.AccountFill, Fill: &f})
	}()

	n := 0
	deadline := time.After(300 * time.Millisecond)
	for {
		select {
		case e := <-ch:
			if e.Kind == domain.AccountFill {
				n++
			}
		case <-deadline:
			if n != 1 {
				t.Errorf("the same fill was announced %d times, want 1", n)
			}
			return
		}
	}
}

// --- positions and balance ---------------------------------------------------

// A position at zero is a position that is gone. Venues report the close as a
// position update with no size rather than as a removal.
func TestAPositionAtZeroIsRemovedRatherThanKept(t *testing.T) {
	a, _ := standing(t)

	open := domain.Position{Venue: domain.Hyperliquid, Symbol: "BTCUSDT", Qty: 0.5, Side: domain.Buy, Entry: 50000}
	a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Position: &open})
	if len(a.Snapshot().Positions) != 1 {
		t.Fatal("the position was never remembered")
	}

	closed := open
	closed.Qty = 0
	a.handle(domain.AccountEvent{Kind: domain.AccountPosition, Position: &closed})
	if got := a.Snapshot().Positions; len(got) != 0 {
		t.Errorf("a closed position is still held: %+v", got)
	}
}

func TestTheBalanceAndTheStreamStateAreKeptAsLastSeen(t *testing.T) {
	a, _ := standing(t)

	b := domain.VenueBalance{Venue: domain.Hyperliquid, Asset: "USDT", Equity: 1234, Free: 1000}
	a.handle(domain.AccountEvent{Kind: domain.AccountBalance, Balance: &b})
	if got := a.Snapshot().Balance.Equity; got != 1234 {
		t.Errorf("equity = %v, want 1234", got)
	}

	st := domain.StreamState{Venue: domain.Hyperliquid, Stale: true}
	a.handle(domain.AccountEvent{Kind: domain.AccountState, State: &st})
	if !a.Snapshot().State.Stale {
		t.Error("the account does not know its stream is interrupted, so it would keep sizing orders")
	}
}

// An event of the right kind carrying nothing is dropped rather than recorded
// as a zero.
func TestAnEmptyEventChangesNothing(t *testing.T) {
	a, led := standing(t)
	for _, kind := range []domain.AccountEventKind{
		domain.AccountOrder, domain.AccountFill, domain.AccountPosition,
		domain.AccountBalance, domain.AccountState,
	} {
		a.handle(domain.AccountEvent{Kind: kind})
	}
	snap := a.Snapshot()
	if len(snap.Orders) != 0 || len(snap.Positions) != 0 || snap.Balance.Equity != 0 {
		t.Errorf("an empty event left something behind: %+v", snap)
	}
	if len(led.recorded()) != 0 {
		t.Error("an empty order event was written to the ledger")
	}
}

// --- protection on fill ------------------------------------------------------

// An entry the ledger has no bracket for asks the venue nothing. This is the
// ordinary case, and the trader is nil here, so reaching one would panic.
func TestAnEntryWithNoBracketOnFilePlacesNothing(t *testing.T) {
	a, _ := standing(t)
	o := order(domain.Order{Status: domain.StatusFilled})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})
}

// A protective leg filling is not an entry filling, and must not trigger a
// second bracket.
func TestAProtectiveLegFillingIsNotAnEntryFilling(t *testing.T) {
	a, led := standing(t)
	led.rows["V-TP"] = store.OrderRow{
		ID: uuid.New(), VenueOrderID: "V-TP", TakeProfit: 55000, StopLoss: 45000,
	}
	o := order(domain.Order{Status: domain.StatusFilled, Purpose: domain.PurposeTP, VenueOrderID: "V-TP"})
	// Reaching placeProtection would panic on the nil trader, which is the
	// assertion: a leg must return before that.
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})
}

// So is an exit.
func TestAReduceOnlyFillIsNotAnEntryFilling(t *testing.T) {
	a, led := standing(t)
	led.rows["V-X"] = store.OrderRow{
		ID: uuid.New(), VenueOrderID: "V-X", TakeProfit: 55000, StopLoss: 45000,
	}
	o := order(domain.Order{Status: domain.StatusFilled, VenueOrderID: "V-X", ReduceOnly: true})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})
}

// Hyperliquid's modify replaces an order under a new venue id with the same
// client id. Kept under the old id as well, the order was missing from the
// next listing, looked up, found cancelled, and that cancel was written over
// the ledger row the replacement lives in: on the live venue a dragged limit
// went back to its old id and price and was marked cancelled while it rested.
func TestAReplacedOrderIsKeptOnlyUnderItsNewID(t *testing.T) {
	a, _ := standing(t)
	old := order(domain.Order{VenueOrderID: "V-1", ClientOrderID: "C-1"})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &old})

	moved := order(domain.Order{VenueOrderID: "V-2", ClientOrderID: "C-1"})
	a.handle(domain.AccountEvent{Kind: domain.AccountOrder, Order: &moved})

	if _, ok := liveOrder(a.Snapshot(), "V-1"); ok {
		t.Error("the replaced order is still held under its old id")
	}
	if _, ok := liveOrder(a.Snapshot(), "V-2"); !ok {
		t.Error("the replacement is not held")
	}
}
