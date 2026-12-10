package server

import (
	"context"
	"sync"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// fakeLedger is the order record, in a map.
//
// It keeps the one property the real one is there for: a client order id may be
// claimed once. That is what makes a double click collide with a constraint
// instead of opening a second position, and it is the behaviour the tests in
// orderpath_test.go are actually about.
type fakeLedger struct {
	mu sync.Mutex

	byCOID map[string]store.OrderRow
	byID   map[uuid.UUID]store.OrderRow

	// What to fail, and how. Zero means the ledger works.
	claimErr  error
	updateErr error
	levelsErr error

	// What was asked of it, in order, so a test can say what should have been
	// recorded rather than only what should have been answered.
	claimed []store.OrderRow
	sent    []uuid.UUID
	failed  []store.OrderRow
	levels  map[uuid.UUID][2]float64
	updates []domain.Order
}

func newFakeLedger() *fakeLedger {
	return &fakeLedger{
		byCOID: map[string]store.OrderRow{},
		byID:   map[uuid.UUID]store.OrderRow{},
		levels: map[uuid.UUID][2]float64{},
	}
}

func (l *fakeLedger) ClaimOrder(_ context.Context, o store.OrderRow) (store.OrderRow, bool, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.claimErr != nil {
		return store.OrderRow{}, false, l.claimErr
	}
	if have, ok := l.byCOID[o.ClientOrderID]; ok {
		return have, false, nil
	}
	if o.ID == uuid.Nil {
		o.ID = uuid.New()
	}
	l.byCOID[o.ClientOrderID] = o
	l.byID[o.ID] = o
	l.claimed = append(l.claimed, o)
	return o, true, nil
}

func (l *fakeLedger) Order(_ context.Context, _, id uuid.UUID) (store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	row, ok := l.byID[id]
	if !ok {
		// What the real one answers, and what resolveOrder branches on. A plain
		// error here is a 500 where the code says 404, which is what this fake
		// used to report and no test had ever asked.
		return store.OrderRow{}, store.ErrNoOrder
	}
	return row, nil
}

func (l *fakeLedger) OrderByVenueID(_ context.Context, _ uuid.UUID, _ domain.Venue, venueOrderID string) (store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, row := range l.byID {
		if row.VenueOrderID == venueOrderID {
			return row, nil
		}
	}
	return store.OrderRow{}, store.ErrNoOrder
}

func (l *fakeLedger) OrderByClientID(_ context.Context, _ uuid.UUID, _ domain.Venue, coid string) (store.OrderRow, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if row, ok := l.byCOID[coid]; ok {
		return row, nil
	}
	return store.OrderRow{}, store.ErrNoOrder
}

func (l *fakeLedger) MarkOrderSent(_ context.Context, id uuid.UUID, venueOrderID string, status domain.OrderStatus, _ any) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.updateErr != nil {
		return l.updateErr
	}
	row := l.byID[id]
	row.VenueOrderID, row.Status = venueOrderID, status
	l.byID[id] = row
	l.byCOID[row.ClientOrderID] = row
	l.sent = append(l.sent, id)
	return nil
}

func (l *fakeLedger) MarkOrderFailed(_ context.Context, id uuid.UUID, status domain.OrderStatus, reason string) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	row := l.byID[id]
	row.Status, row.RejectReason = status, reason
	l.byID[id] = row
	l.byCOID[row.ClientOrderID] = row
	l.failed = append(l.failed, row)
	return nil
}

func (l *fakeLedger) SetOrderLevels(_ context.Context, id uuid.UUID, tp, sl float64) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.levelsErr != nil {
		return l.levelsErr
	}
	l.levels[id] = [2]float64{tp, sl}
	return nil
}

func (l *fakeLedger) ApplyOrderUpdate(_ context.Context, _ uuid.UUID, o domain.Order, _ any) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.updateErr == nil {
		l.updates = append(l.updates, o)
	}
	return l.updateErr
}

func (l *fakeLedger) RecentOrders(context.Context, uuid.UUID, domain.Venue, int) ([]store.OrderRow, error) {
	return nil, nil
}

// lastFailure is the status the ledger was told to record, or "" if it was
// never told anything.
func (l *fakeLedger) lastFailure() domain.OrderStatus {
	l.mu.Lock()
	defer l.mu.Unlock()
	if len(l.failed) == 0 {
		return ""
	}
	return l.failed[len(l.failed)-1].Status
}
