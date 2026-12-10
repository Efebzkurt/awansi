package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// ErrNoOrder means no such order belongs to this user.
var ErrNoOrder = errors.New("store: no such order")

// OrderRow is one row of the order ledger.
type OrderRow struct {
	ID            uuid.UUID
	UserID        uuid.UUID
	Venue         domain.Venue
	Symbol        domain.Symbol
	ClientOrderID string
	VenueOrderID  string
	ParentID      *uuid.UUID
	Purpose       domain.OrderPurpose
	Side          domain.Side
	Type          domain.OrderType
	Price         float64
	TriggerPrice  float64
	Qty           float64
	FilledQty     float64
	AvgPrice      float64
	ReduceOnly    bool
	Leverage      int
	// TakeProfit and StopLoss are the levels this entry carries as a plan until
	// it fills. Zero means no level of this kind. Legs already placed are
	// child rows instead.
	TakeProfit   float64
	StopLoss     float64
	Status       domain.OrderStatus
	RejectReason string
	SubmittedAt  time.Time
	UpdatedAt    time.Time
}

// ClaimOrder reserves a client order id before anything is sent to the venue.
//
// This is the idempotency gate, and the ordering is the point: the row exists
// before the exchange is called, so a retry, a double-click, a dropped
// response, a browser that resent on reconnect, collides with the unique
// constraint instead of placing a second order.
//
// Returns created=false when the id was already claimed, along with the row
// that claimed it. The caller must then return that row rather than trying
// again: one intended position must never become two.
func (s *Store) ClaimOrder(ctx context.Context, o OrderRow) (OrderRow, bool, error) {
	if o.UserID == uuid.Nil || o.ClientOrderID == "" {
		return OrderRow{}, false, fmt.Errorf("store: an order needs a user and a client order id")
	}
	if o.ID == uuid.Nil {
		o.ID = uuid.New()
	}
	if o.Purpose == "" {
		o.Purpose = domain.PurposeEntry
	}
	if o.Status == "" {
		o.Status = domain.StatusSubmitting
	}

	var id uuid.UUID
	err := s.DB.QueryRowContext(ctx,
		`INSERT INTO orders
		   (id, user_id, venue, symbol, client_order_id, parent_id, purpose,
		    side, type, price, trigger_price, qty, reduce_only, leverage,
		    take_profit, stop_loss, status, venue_order_id)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,
		         -- Cast before NULLIF, every time. Postgres types a bare $n from
		         -- the other argument, and the other argument is the integer 0, so
		         -- NULLIF($11,0) took a trigger of 0.08367 as the integer 0 and
		         -- stored nothing: every price below 1, and the cents of every
		         -- other one.
		         NULLIF($10::numeric,0), NULLIF($11::numeric,0), $12,$13, NULLIF($14::int,0),
		         NULLIF($15::numeric,0), NULLIF($16::numeric,0), $17,
		         -- The venue's id, where the order was already at the venue when
		         -- it was recorded: a target or a stop placed as its own order.
		         -- It was dropped here, so those rows never matched anything
		         -- the venue said about them afterwards, stayed open after the
		         -- venue had cancelled or filled them, and were listed beside
		         -- the real ones on every reload.
		         NULLIF($18,''))
		 ON CONFLICT (user_id, venue, client_order_id) DO NOTHING
		 RETURNING id`,
		o.ID, o.UserID, string(o.Venue), string(o.Symbol), o.ClientOrderID,
		o.ParentID, string(o.Purpose), string(o.Side), string(o.Type),
		o.Price, o.TriggerPrice, o.Qty, o.ReduceOnly, o.Leverage,
		o.TakeProfit, o.StopLoss, string(o.Status), o.VenueOrderID).Scan(&id)

	if errors.Is(err, sql.ErrNoRows) {
		// Already claimed. Hand back what is there so the caller can answer the
		// retry with the original order.
		existing, err := s.OrderByClientID(ctx, o.UserID, o.Venue, o.ClientOrderID)
		return existing, false, err
	}
	if err != nil {
		return OrderRow{}, false, fmt.Errorf("store: claim order: %w", err)
	}
	o.ID = id
	o.SubmittedAt = time.Now()
	return o, true, nil
}

const orderColumns = `id, user_id, venue, symbol, client_order_id,
	COALESCE(venue_order_id,''), parent_id, purpose, side, type,
	COALESCE(price,0), COALESCE(trigger_price,0), qty, filled_qty,
	COALESCE(avg_price,0), reduce_only, COALESCE(leverage,0),
	COALESCE(take_profit,0), COALESCE(stop_loss,0), status,
	reject_reason, submitted_at, updated_at`

func scanOrder(row rowScanner) (OrderRow, error) {
	var o OrderRow
	var venue, symbol, purpose, side, typ, status string
	if err := row.Scan(&o.ID, &o.UserID, &venue, &symbol, &o.ClientOrderID,
		&o.VenueOrderID, &o.ParentID, &purpose, &side, &typ,
		&o.Price, &o.TriggerPrice, &o.Qty, &o.FilledQty,
		&o.AvgPrice, &o.ReduceOnly, &o.Leverage,
		&o.TakeProfit, &o.StopLoss, &status,
		&o.RejectReason, &o.SubmittedAt, &o.UpdatedAt); err != nil {
		return OrderRow{}, err
	}
	o.Venue, o.Symbol = domain.Venue(venue), domain.Symbol(symbol)
	o.Purpose, o.Side = domain.OrderPurpose(purpose), domain.Side(side)
	o.Type, o.Status = domain.OrderType(typ), domain.OrderStatus(status)
	return o, nil
}

// OrderByClientID looks an order up by the id we chose for it.
//
// The lookup that settles an unknown outcome: after a timeout there is no venue
// id, and this is the only handle that exists on both sides.
func (s *Store) OrderByClientID(ctx context.Context, userID uuid.UUID, venue domain.Venue, coid string) (OrderRow, error) {
	o, err := scanOrder(s.DB.QueryRowContext(ctx,
		`SELECT `+orderColumns+` FROM orders
		 WHERE user_id = $1 AND venue = $2 AND client_order_id = $3`,
		userID, string(venue), coid))
	if errors.Is(err, sql.ErrNoRows) {
		return OrderRow{}, ErrNoOrder
	}
	if err != nil {
		return OrderRow{}, fmt.Errorf("store: order: %w", err)
	}
	return o, nil
}

// OrderByVenueID looks an order up by the id the exchange gave it.
//
// The handle a browser actually holds on a live order. What a tab knows about
// a resting order came off the private stream, and those frames carry the
// venue's id and not ours, so this is what a cancel arrives with, unless it
// came from the history panel, which reads whole rows.
//
// Newest first rather than assuming uniqueness: the index on (venue,
// venue_order_id) is not a constraint, and an id a venue reused after a year
// must not make this ambiguous.
func (s *Store) OrderByVenueID(ctx context.Context, userID uuid.UUID, venue domain.Venue, venueOrderID string) (OrderRow, error) {
	if venueOrderID == "" {
		return OrderRow{}, ErrNoOrder
	}
	o, err := scanOrder(s.DB.QueryRowContext(ctx,
		`SELECT `+orderColumns+` FROM orders
		 WHERE user_id = $1 AND venue = $2 AND venue_order_id = $3
		 ORDER BY submitted_at DESC LIMIT 1`,
		userID, string(venue), venueOrderID))
	if errors.Is(err, sql.ErrNoRows) {
		return OrderRow{}, ErrNoOrder
	}
	if err != nil {
		return OrderRow{}, fmt.Errorf("store: order: %w", err)
	}
	return o, nil
}

// Order looks one up by its own id, scoped to its owner.
func (s *Store) Order(ctx context.Context, userID, id uuid.UUID) (OrderRow, error) {
	o, err := scanOrder(s.DB.QueryRowContext(ctx,
		`SELECT `+orderColumns+` FROM orders WHERE user_id = $1 AND id = $2`, userID, id))
	if errors.Is(err, sql.ErrNoRows) {
		return OrderRow{}, ErrNoOrder
	}
	if err != nil {
		return OrderRow{}, fmt.Errorf("store: order: %w", err)
	}
	return o, nil
}

// MarkOrderSent records what the venue said when the order was accepted.
func (s *Store) MarkOrderSent(ctx context.Context, id uuid.UUID, venueOrderID string, status domain.OrderStatus, raw any) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE orders SET venue_order_id = NULLIF($2,''), status = $3,
		        raw = $4, updated_at = now()
		 WHERE id = $1`,
		id, venueOrderID, string(status), rawJSON(raw))
	return err
}

// SetOrderLevels records the bracket an order now carries.
//
// Written after the exchange has agreed to it, never before: this column is the
// answer to "where is my stop", and a value here that the venue never accepted
// is the drawing-on-a-canvas lie this terminal exists not to tell.
//
// Zero clears a level, which is what dragging one off the chart means.
func (s *Store) SetOrderLevels(ctx context.Context, id uuid.UUID, tp, sl float64) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE orders SET take_profit = NULLIF($2::numeric,0), stop_loss = NULLIF($3::numeric,0),
		        updated_at = now()
		 WHERE id = $1`, id, tp, sl)
	if err != nil {
		return fmt.Errorf("store: set order levels: %w", err)
	}
	return nil
}

// MarkOrderFailed records a refusal, with the venue's own words.
func (s *Store) MarkOrderFailed(ctx context.Context, id uuid.UUID, status domain.OrderStatus, reason string) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE orders SET status = $2, reject_reason = $3, updated_at = now(),
		        closed_at = CASE WHEN $2 IN ('rejected','canceled','expired') THEN now() ELSE closed_at END
		 WHERE id = $1`,
		id, string(status), truncate(reason, 400))
	return err
}

// ApplyOrderUpdate folds one exchange-reported order into the ledger.
//
// Matched on the venue's id first and ours second, because a venue reports its
// own id on every update while the client id is echoed only sometimes.
//
// The status is only ever moved forward. Venue updates can arrive out of order,
// a websocket frame and a reconciliation poll racing, and letting a stale
// "open" overwrite a "filled" would show a position as still working after it
// had closed.
func (s *Store) ApplyOrderUpdate(ctx context.Context, userID uuid.UUID, o domain.Order, raw any) error {
	if o.VenueOrderID == "" && o.ClientOrderID == "" {
		return nil
	}
	_, err := s.DB.ExecContext(ctx,
		`UPDATE orders SET
		   venue_order_id = COALESCE(NULLIF($3,''), venue_order_id),
		   filled_qty = GREATEST(filled_qty, $4::numeric),
		   -- Cast, for the reason ClaimOrder gives: compared with the integer 0,
		   -- a bare $n is typed as an integer, and 0.0003 BTC or a DOGE price
		   -- would be read as nothing at all.
		   avg_price = CASE WHEN $5::numeric > 0 THEN $5::numeric ELSE avg_price END,
		   -- What the order is now, where the venue said so. An amendment moves
		   -- the price or the size, and a ledger that kept the figures the order
		   -- went in with would disagree with the exchange from then on. Zero
		   -- means the frame did not carry it, which is not the same as zero.
		   price = CASE WHEN $10::numeric > 0 THEN $10::numeric ELSE price END,
		   trigger_price = CASE WHEN $11::numeric > 0 THEN $11::numeric ELSE trigger_price END,
		   qty = CASE WHEN $12::numeric > 0 THEN $12::numeric ELSE qty END,
		   status = CASE
		     WHEN status IN ('filled','canceled','rejected','expired') THEN status
		     ELSE $6 END,
		   reject_reason = CASE WHEN $7 <> '' THEN $7 ELSE reject_reason END,
		   raw = COALESCE($8, raw),
		   closed_at = CASE
		     WHEN $6 IN ('filled','canceled','rejected','expired') AND closed_at IS NULL
		     THEN now() ELSE closed_at END,
		   updated_at = now()
		 WHERE user_id = $1 AND venue = $2
		   AND (($3 <> '' AND venue_order_id = $3)
		     OR ($9 <> '' AND client_order_id = $9
		         -- An ending reported under one venue id ends only that order.
		         -- Hyperliquid's modify replaces an order under a new id and keeps
		         -- the client id, so the old id's "canceled" arrives with the
		         -- client id of the replacement, which is still resting. Matched
		         -- by client id, it ended the live row, and the status never
		         -- moves back. A row with no venue id yet is still ours to end.
		         AND NOT ($3 <> '' AND venue_order_id IS NOT NULL AND venue_order_id <> $3
		                  AND $6 IN ('filled','canceled','rejected','expired'))))`,
		userID, string(o.Venue), o.VenueOrderID, o.FilledQty, o.AvgPrice,
		string(o.Status), truncate(o.RejectReason, 400), rawJSON(raw), o.ClientOrderID,
		o.Price, o.TriggerPrice, o.Qty)
	if err != nil {
		return fmt.Errorf("store: apply order update: %w", err)
	}
	return nil
}

// ClaimProtection reserves the one bracket an entry gets.
//
// True for exactly one caller per entry, whichever process or account it runs
// in: the UPDATE only matches while protected_at is empty. A caller that then
// fails to place the bracket must call ReleaseProtection, or the entry is
// recorded as protected while its position has no stop.
func (s *Store) ClaimProtection(ctx context.Context, entryID uuid.UUID) (bool, error) {
	var id uuid.UUID
	err := s.DB.QueryRowContext(ctx,
		`UPDATE orders SET protected_at = now()
		 WHERE id = $1 AND protected_at IS NULL
		 RETURNING id`, entryID).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, fmt.Errorf("store: claim protection: %w", err)
	}
	return true, nil
}

// ReleaseProtection hands a claim back after the bracket could not be placed,
// so the next thing to notice the fill tries again.
func (s *Store) ReleaseProtection(ctx context.Context, entryID uuid.UUID) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE orders SET protected_at = NULL WHERE id = $1`, entryID)
	if err != nil {
		return fmt.Errorf("store: release protection: %w", err)
	}
	return nil
}

// UnprotectedEntries is one account's entries that have filled, at least in
// part, carry a target or a stop, and have not had their bracket placed.
//
// A day back and no further: past that a fill nobody protected is history,
// and placing a stop for it now would act on a position that has long since
// moved on. ProtectEntry checks what is open before it places anything.
func (s *Store) UnprotectedEntries(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]OrderRow, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+orderColumns+` FROM orders
		 WHERE user_id = $1 AND venue = $2
		   AND purpose = 'entry' AND NOT reduce_only AND protected_at IS NULL
		   AND (take_profit IS NOT NULL OR stop_loss IS NOT NULL)
		   AND filled_qty > 0
		   AND updated_at > now() - interval '24 hours'
		 ORDER BY updated_at`, userID, string(venue))
	if err != nil {
		return nil, fmt.Errorf("store: unprotected entries: %w", err)
	}
	defer rows.Close()
	return collectOrders(rows)
}

// AccountKey names one user's connection to one venue.
type AccountKey struct {
	UserID uuid.UUID
	Venue  domain.Venue
}

// LiveOrderAccounts is every connection with an order whose outcome the ledger
// does not know, a request that went out and never came back, or an entry
// that filled and is still waiting for its bracket: the accounts the
// background reconciler has something to repair on.
//
// Not an order that is simply resting. One with a bracket planned on it is
// watched against the price by package armed, which asks the venue about that
// order alone and only when the price is near it; one without is the
// browser's to report when it ends, and the next pass settles the rest. A
// full pass is about eighty weight on one server IP shared by every user, and
// reading each account with a resting order every five minutes spent it on
// orders that were, every time, still resting.
//
// Only connections whose key still works, since a pass on a key the venue
// refuses can only fail.
func (s *Store) LiveOrderAccounts(ctx context.Context) ([]AccountKey, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT DISTINCT o.user_id, o.venue FROM orders o
		 JOIN exchange_credentials c ON c.user_id = o.user_id AND c.venue = o.venue
		 WHERE c.status = 'ok'
		   AND (o.status IN ('submitting','unknown')
		     OR (o.purpose = 'entry' AND NOT o.reduce_only AND o.protected_at IS NULL
		         AND (o.take_profit IS NOT NULL OR o.stop_loss IS NOT NULL)
		         AND o.filled_qty > 0
		         AND o.updated_at > now() - interval '24 hours'))`)
	if err != nil {
		return nil, fmt.Errorf("store: live order accounts: %w", err)
	}
	defer rows.Close()
	var out []AccountKey
	for rows.Next() {
		var k AccountKey
		var venue string
		if err := rows.Scan(&k.UserID, &venue); err != nil {
			return nil, err
		}
		k.Venue = domain.Venue(venue)
		out = append(out, k)
	}
	return out, rows.Err()
}

// ArmedEntries is every entry resting at a venue with a bracket planned on it
// and not yet placed, across every user whose key still works: what package
// armed watches the price for. Its fill is when the bracket is due, and
// nothing else on this side would notice it in time.
func (s *Store) ArmedEntries(ctx context.Context) ([]OrderRow, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+orderColumns+` FROM orders o
		 WHERE purpose = 'entry' AND NOT reduce_only AND protected_at IS NULL
		   AND (take_profit IS NOT NULL OR stop_loss IS NOT NULL)
		   AND status IN ('open','partial')
		   AND venue_order_id IS NOT NULL AND venue_order_id <> ''
		   AND EXISTS (SELECT 1 FROM exchange_credentials c
		               WHERE c.user_id = o.user_id AND c.venue = o.venue AND c.status = 'ok')
		 ORDER BY submitted_at`)
	if err != nil {
		return nil, fmt.Errorf("store: armed entries: %w", err)
	}
	defer rows.Close()
	return collectOrders(rows)
}

// LiveOrders is everything whose outcome is not yet settled, for the reconciler.
func (s *Store) LiveOrders(ctx context.Context, userID uuid.UUID) ([]OrderRow, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+orderColumns+` FROM orders
		 WHERE user_id = $1 AND status IN ('submitting','open','partial','unknown')
		 ORDER BY submitted_at`, userID)
	if err != nil {
		return nil, fmt.Errorf("store: live orders: %w", err)
	}
	defer rows.Close()
	return collectOrders(rows)
}

// RecentOrders is the order history one tab shows.
func (s *Store) RecentOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, limit int) ([]OrderRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.DB.QueryContext(ctx,
		`SELECT `+orderColumns+` FROM orders
		 WHERE user_id = $1 AND ($2 = '' OR venue = $2)
		 ORDER BY submitted_at DESC LIMIT $3`, userID, string(venue), limit)
	if err != nil {
		return nil, fmt.Errorf("store: recent orders: %w", err)
	}
	defer rows.Close()
	return collectOrders(rows)
}

func collectOrders(rows *sql.Rows) ([]OrderRow, error) {
	var out []OrderRow
	for rows.Next() {
		o, err := scanOrder(rows)
		if err != nil {
			return nil, err
		}
		out = append(out, o)
	}
	return out, rows.Err()
}

// rawJSON keeps the venue's own payload, which is what settles a disputed fill.
func rawJSON(v any) any {
	if v == nil {
		return nil
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	return b
}
