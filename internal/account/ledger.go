package account

import (
	"context"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/google/uuid"
)

// ledger is what an Account writes to and reads back.
//
// Narrow, and named for what an account needs rather than for what provides it.
// store.Store has many more methods; an Account uses these, and the two it
// does not, Credential and CredentialUsers, belong to the Hub and its sweep,
// which are a different job and keep the concrete type.
//
// The reason for the interface is handle(): it is where an order's lifecycle is
// decided, it persists before it publishes, and until this existed there was no
// way to ask it anything without a Postgres. A fill arriving twice, an order
// reaching a terminal state, a bracket placed on a fill that happened while the
// daemon was down, all of it went unasserted.
type ledger interface {
	ApplyOrderUpdate(ctx context.Context, userID uuid.UUID, o domain.Order, raw any) error
	RecordFill(ctx context.Context, userID uuid.UUID, f domain.Fill) (bool, error)
	OrderByVenueID(ctx context.Context, userID uuid.UUID, venue domain.Venue, venueOrderID string) (store.OrderRow, error)
	OrderByClientID(ctx context.Context, userID uuid.UUID, venue domain.Venue, coid string) (store.OrderRow, error)
	ClaimOrder(ctx context.Context, o store.OrderRow) (store.OrderRow, bool, error)
	ClaimProtection(ctx context.Context, entryID uuid.UUID) (bool, error)
	ReleaseProtection(ctx context.Context, entryID uuid.UUID) error
	UnprotectedEntries(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]store.OrderRow, error)
	MarkOrderFailed(ctx context.Context, id uuid.UUID, status domain.OrderStatus, reason string) error
	SetCredentialStatus(ctx context.Context, userID uuid.UUID, venue domain.Venue, status, note string) error
	LiveOrders(ctx context.Context, userID uuid.UUID) ([]store.OrderRow, error)
	RecentOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, limit int) ([]store.OrderRow, error)
	LastFillMS(ctx context.Context, userID uuid.UUID, venue domain.Venue) (int64, error)
}

// *store.Store already satisfies it. Stated here so a signature drifting on
// either side is a compile error in this file rather than a surprise at the
// call that needed it.
var _ ledger = (*store.Store)(nil)
