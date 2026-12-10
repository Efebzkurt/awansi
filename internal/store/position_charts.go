package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// The kept charts of closed positions. See migrations/0021_position_charts.sql.
//
// The chart goes in and comes out as the JSON it is served as: what is in it
// is the account package's to say, and the store only keeps it.

// PositionChart is the chart kept for one closed position, and whether there
// is one.
func (s *Store) PositionChart(ctx context.Context, userID uuid.UUID, venue domain.Venue, positionID string) ([]byte, bool, error) {
	var chart []byte
	err := s.DB.QueryRowContext(ctx,
		`SELECT chart FROM position_charts
		 WHERE user_id = $1 AND venue = $2 AND position_id = $3`,
		userID, string(venue), positionID).Scan(&chart)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("store: position chart: %w", err)
	}
	return chart, true, nil
}

// SavePositionChart keeps a closed position's chart. One already kept is left
// as it is: a closed position's chart does not change, and two people opening
// it at once should not race to write the same thing twice.
func (s *Store) SavePositionChart(ctx context.Context, userID uuid.UUID, venue domain.Venue, sym domain.Symbol, positionID string, chart []byte, savedMS int64) error {
	_, err := s.DB.ExecContext(ctx,
		`INSERT INTO position_charts (user_id, venue, position_id, symbol, chart, saved_ms)
		 VALUES ($1, $2, $3, $4, $5, $6)
		 ON CONFLICT (user_id, venue, position_id) DO NOTHING`,
		userID, string(venue), positionID, string(sym), chart, savedMS)
	if err != nil {
		return fmt.Errorf("store: save position chart: %w", err)
	}
	return nil
}
