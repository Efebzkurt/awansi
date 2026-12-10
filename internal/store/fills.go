package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// RecordFill stores one execution, and reports whether it was new.
//
// Duplicates are expected rather than exceptional: after a websocket gap the
// repair refetches trade history, and most of what comes back has already been
// seen. The unique constraint makes that a no-op, and the boolean is what stops
// a replayed fill being announced to the user a second time.
func (s *Store) RecordFill(ctx context.Context, userID uuid.UUID, f domain.Fill) (bool, error) {
	if f.VenueTradeID == "" {
		return false, nil
	}
	var id int64
	err := s.DB.QueryRowContext(ctx,
		`INSERT INTO fills
		   (user_id, venue, symbol, order_id, venue_order_id, venue_trade_id,
		    side, price, qty, fee, fee_asset, realized_pnl, at_ms)
		 VALUES ($1,$2,$3,
		         -- $4 and $5 are the same id, one for the lookup and one for the
		         -- column. Both have to be used: a parameter the statement never
		         -- reads has no type Postgres can give it, and the whole insert
		         -- is refused with 42P18. The lookup read $5 as well, so no fill
		         -- was ever recorded.
		         (SELECT id FROM orders
		           WHERE user_id = $1 AND venue = $2 AND venue_order_id = NULLIF($4,'')
		           LIMIT 1),
		         NULLIF($5,''), $6,$7,$8,$9,$10,$11, NULLIF($12::numeric,0), $13)
		 ON CONFLICT (user_id, venue, venue_trade_id) DO NOTHING
		 RETURNING id`,
		userID, string(f.Venue), string(f.Symbol), f.VenueOrderID, f.VenueOrderID,
		f.VenueTradeID, string(f.Side), f.Price, f.Qty, f.Fee, f.FeeAsset,
		f.RealizedPnL, f.AtMS).Scan(&id)

	if errors.Is(err, sql.ErrNoRows) {
		return false, nil // already had it
	}
	if err != nil {
		return false, fmt.Errorf("store: record fill: %w", err)
	}
	return true, nil
}

// LastFillMS is where a gap repair starts from.
func (s *Store) LastFillMS(ctx context.Context, userID uuid.UUID, venue domain.Venue) (int64, error) {
	var ms sql.NullInt64
	err := s.DB.QueryRowContext(ctx,
		`SELECT MAX(at_ms) FROM fills WHERE user_id = $1 AND venue = $2`,
		userID, string(venue)).Scan(&ms)
	if err != nil {
		return 0, err
	}
	if !ms.Valid {
		return 0, nil
	}
	return ms.Int64, nil
}
