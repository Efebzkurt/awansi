package store

import (
	"context"
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// What the position history tab is read from: the executions with the
// position before each, and the funding payments. See
// migrations/0020_position_history.sql.

// PositionTrades is every execution on file up to a time, oldest first, with
// the position before each: what a position history is read from. All of
// them rather than a range's, because a position closed in the range may have
// opened long before it. Hyperliquid keeps ten thousand fills, so this is a
// few thousand rows at the most, read from the account's time index.
func (s *Store) PositionTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue, to int64) ([]domain.TradeRecord, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT symbol, trade_id, side, price::text, qty::text,
		        COALESCE(commission::text, ''), COALESCE(realized_pnl::text, ''),
		        at_ms, COALESCE(start_position::text, '')
		 FROM history_trades
		 WHERE user_id = $1 AND venue = $2 AND at_ms <= $3
		 ORDER BY at_ms, symbol, length(trade_id), trade_id`,
		userID, string(venue), to)
	if err != nil {
		return nil, fmt.Errorf("store: position trades: %w", err)
	}
	defer rows.Close()
	var out []domain.TradeRecord
	for rows.Next() {
		var r domain.TradeRecord
		var sym, side string
		if err := rows.Scan(&sym, &r.ID, &side, &r.Price, &r.Qty, &r.Commission, &r.RealizedPnL, &r.AtMS, &r.StartPosition); err != nil {
			return nil, err
		}
		r.Symbol, r.Side = domain.Symbol(sym), domain.Side(side)
		out = append(out, r)
	}
	return out, rows.Err()
}

// SaveHistoryFunding stores funding payments read from the exchange. A payment
// never changes once made, so one already on file is left as it is. All or
// nothing, so a range is never half written.
func (s *Store) SaveHistoryFunding(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.FundingPayment) error {
	if len(rows) == 0 {
		return nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: history funding: %w", err)
	}
	defer tx.Rollback()
	stmt, err := tx.PrepareContext(ctx,
		`INSERT INTO history_funding (user_id, venue, symbol, at_ms, amount)
		 VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (user_id, venue, symbol, at_ms) DO NOTHING`)
	if err != nil {
		return fmt.Errorf("store: history funding: %w", err)
	}
	defer stmt.Close()
	for _, r := range rows {
		if _, err := stmt.ExecContext(ctx, userID, string(venue), string(r.Symbol), r.AtMS, r.Amount); err != nil {
			return fmt.Errorf("store: history funding %s at %d: %w", r.Symbol, r.AtMS, err)
		}
	}
	return tx.Commit()
}

// HistoryFunding is every funding payment on file in [from, to], oldest first.
func (s *Store) HistoryFunding(ctx context.Context, userID uuid.UUID, venue domain.Venue, from, to int64) ([]domain.FundingPayment, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT symbol, at_ms, amount::text
		 FROM history_funding
		 WHERE user_id = $1 AND venue = $2 AND at_ms BETWEEN $3 AND $4
		 ORDER BY at_ms, symbol`,
		userID, string(venue), from, to)
	if err != nil {
		return nil, fmt.Errorf("store: history funding: %w", err)
	}
	defer rows.Close()
	var out []domain.FundingPayment
	for rows.Next() {
		var r domain.FundingPayment
		var sym string
		if err := rows.Scan(&sym, &r.AtMS, &r.Amount); err != nil {
			return nil, err
		}
		r.Symbol = domain.Symbol(sym)
		out = append(out, r)
	}
	return out, rows.Err()
}
