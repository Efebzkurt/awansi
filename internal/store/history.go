package store

import (
	"context"
	"fmt"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// The archive behind the two history tabs. See migrations/0012_history.sql.

// Coverage kinds, as the history_coverage table names them.
const (
	CoverIncome         = "income"
	CoverTrades         = "trades"
	CoverOrders         = "orders"
	CoverOrdersUnfilled = "orders_unfilled"
	// CoverFunding is the funding read, account wide, under the empty symbol.
	CoverFunding = "funding"
	// CoverStarts is a market whose fills on file have been read with their
	// start positions. A market archived before there was a column for them is
	// read again over its whole span once, and then marked.
	CoverStarts = "starts"
)

// StatusGone is the archive's word for an ordinary order the exchange has
// stopped listing since it was last read open, so how it ended is not known.
const StatusGone = "GONE"

// Interval is a span read in full, inclusive at both ends.
type Interval struct {
	From int64 `json:"from_ms"`
	To   int64 `json:"to_ms"`
}

// Coverage is every span on file for one account, by kind and then by market.
type Coverage map[string]map[domain.Symbol]Interval

// Get returns one span and whether there is one.
func (c Coverage) Get(kind string, sym domain.Symbol) (Interval, bool) {
	iv, ok := c[kind][sym]
	return iv, ok
}

// OrderKey names one archived order.
type OrderKey struct {
	Kind      domain.OrderKind
	Symbol    domain.Symbol
	ID        string
	CreatedMS int64
}

// nullDecimal is a figure for a NUMERIC column: empty is NULL, not zero.
func nullDecimal(s string) any {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	return s
}

// SaveHistoryTrades stores executions read from the exchange.
//
// An execution never changes once made, so one already on file is left as it
// is, except to fill in what an older read did not keep: the direction, and
// the position before it. All or nothing, so a range is never half written.
func (s *Store) SaveHistoryTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.TradeRecord) error {
	if len(rows) == 0 {
		return nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: history trades: %w", err)
	}
	defer tx.Rollback()
	stmt, err := tx.PrepareContext(ctx,
		`INSERT INTO history_trades
		   (user_id, venue, symbol, trade_id, order_id, side, position_side,
		    price, qty, quote_qty, commission, commission_asset, realized_pnl, maker, at_ms, dir, start_position)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
		 ON CONFLICT (user_id, venue, symbol, trade_id) DO UPDATE SET
		   dir = CASE WHEN history_trades.dir = '' THEN EXCLUDED.dir ELSE history_trades.dir END,
		   start_position = COALESCE(history_trades.start_position, EXCLUDED.start_position)
		 WHERE (history_trades.dir = '' AND EXCLUDED.dir <> '')
		    OR (history_trades.start_position IS NULL AND EXCLUDED.start_position IS NOT NULL)`)
	if err != nil {
		return fmt.Errorf("store: history trades: %w", err)
	}
	defer stmt.Close()
	for _, r := range rows {
		if _, err := stmt.ExecContext(ctx, userID, string(venue), string(r.Symbol), r.ID, r.OrderID,
			string(r.Side), r.PositionSide, r.Price, r.Qty, nullDecimal(r.QuoteQty),
			nullDecimal(r.Commission), r.CommissionAsset, nullDecimal(r.RealizedPnL), r.Maker, r.AtMS, r.Dir,
			nullDecimal(r.StartPosition)); err != nil {
			return fmt.Errorf("store: history trade %s: %w", r.ID, err)
		}
	}
	return tx.Commit()
}

// SaveHistoryOrders stores orders read from the exchange.
//
// An order the archive already holds as final is left alone. One still open is
// replaced by what the exchange says now, which is how a resting order's fill
// or cancellation reaches the archive.
func (s *Store) SaveHistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue, rows []domain.OrderRecord) error {
	if len(rows) == 0 {
		return nil
	}
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("store: history orders: %w", err)
	}
	defer tx.Rollback()
	stmt, err := tx.PrepareContext(ctx,
		`INSERT INTO history_orders
		   (user_id, venue, kind, symbol, order_id, client_id, side, position_side, type, orig_type,
		    price, avg_price, trigger_price, working_type, orig_qty, executed_qty, cum_quote,
		    status, final, time_in_force, reduce_only, close_position, created_ms, updated_ms,
		    actual_order_id)
		 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25)
		 ON CONFLICT (user_id, venue, kind, symbol, order_id) DO UPDATE SET
		   client_id = EXCLUDED.client_id, side = EXCLUDED.side,
		   position_side = EXCLUDED.position_side, type = EXCLUDED.type,
		   orig_type = EXCLUDED.orig_type, price = EXCLUDED.price,
		   avg_price = EXCLUDED.avg_price, trigger_price = EXCLUDED.trigger_price,
		   working_type = EXCLUDED.working_type, orig_qty = EXCLUDED.orig_qty,
		   executed_qty = EXCLUDED.executed_qty, cum_quote = EXCLUDED.cum_quote,
		   status = EXCLUDED.status, final = EXCLUDED.final,
		   time_in_force = EXCLUDED.time_in_force, reduce_only = EXCLUDED.reduce_only,
		   close_position = EXCLUDED.close_position, created_ms = EXCLUDED.created_ms,
		   updated_ms = EXCLUDED.updated_ms, actual_order_id = EXCLUDED.actual_order_id
		 WHERE NOT history_orders.final`)
	if err != nil {
		return fmt.Errorf("store: history orders: %w", err)
	}
	defer stmt.Close()
	for _, r := range rows {
		if _, err := stmt.ExecContext(ctx, userID, string(venue), string(r.Kind), string(r.Symbol), r.ID,
			r.ClientID, string(r.Side), r.PositionSide, r.Type, r.OrigType,
			nullDecimal(r.Price), nullDecimal(r.AvgPrice), nullDecimal(r.TriggerPrice), r.WorkingType,
			nullDecimal(r.OrigQty), nullDecimal(r.ExecutedQty), nullDecimal(r.CumQuote),
			r.Status, r.Final(), r.TimeInForce, r.ReduceOnly, r.ClosePosition, r.CreatedMS, r.UpdatedMS,
			r.ActualOrderID); err != nil {
			return fmt.Errorf("store: history order %s: %w", r.ID, err)
		}
	}
	return tx.Commit()
}

// SettleHistoryOrder writes the exchange's final word on an order still open in
// the archive, as the private stream reported it.
//
// Only a status and a time: the figures of a filled order come from the next
// read, which the exchange keeps for ninety days. What this exists for is the
// cancelled order that never filled, which the exchange may already have
// deleted by the time anything reads it, so the stream is the only witness to
// which of cancelled or expired it was.
func (s *Store) SettleHistoryOrder(ctx context.Context, userID uuid.UUID, venue domain.Venue,
	sym domain.Symbol, orderID, status string, atMS int64) error {
	if orderID == "" || status == "" {
		return nil
	}
	_, err := s.DB.ExecContext(ctx,
		`UPDATE history_orders SET status = $5, final = true, updated_ms = $6
		 WHERE user_id = $1 AND venue = $2 AND kind = 'order' AND symbol = $3 AND order_id = $4
		   AND NOT final`,
		userID, string(venue), string(sym), orderID, status, atMS)
	if err != nil {
		return fmt.Errorf("store: settle history order: %w", err)
	}
	return nil
}

// MarkHistoryOrderGone records that the exchange no longer has an order the
// archive holds as open. See StatusGone.
func (s *Store) MarkHistoryOrderGone(ctx context.Context, userID uuid.UUID, venue domain.Venue, k OrderKey) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE history_orders SET status = $6, final = true
		 WHERE user_id = $1 AND venue = $2 AND kind = $3 AND symbol = $4 AND order_id = $5 AND NOT final`,
		userID, string(venue), string(k.Kind), string(k.Symbol), k.ID, StatusGone)
	if err != nil {
		return fmt.Errorf("store: history order gone: %w", err)
	}
	return nil
}

// OpenHistoryOrders lists archived orders the exchange may still change.
func (s *Store) OpenHistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]OrderKey, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT kind, symbol, order_id, created_ms FROM history_orders
		 WHERE user_id = $1 AND venue = $2 AND NOT final
		 ORDER BY created_ms`, userID, string(venue))
	if err != nil {
		return nil, fmt.Errorf("store: open history orders: %w", err)
	}
	defer rows.Close()
	var out []OrderKey
	for rows.Next() {
		var k OrderKey
		var kind, sym string
		if err := rows.Scan(&kind, &sym, &k.ID, &k.CreatedMS); err != nil {
			return nil, err
		}
		k.Kind, k.Symbol = domain.OrderKind(kind), domain.Symbol(sym)
		out = append(out, k)
	}
	return out, rows.Err()
}

// NoteHistorySymbols records markets this account has touched.
func (s *Store) NoteHistorySymbols(ctx context.Context, userID uuid.UUID, venue domain.Venue, syms []domain.Symbol, atMS int64) error {
	for _, sym := range syms {
		if sym == "" {
			continue
		}
		if _, err := s.DB.ExecContext(ctx,
			`INSERT INTO history_symbols (user_id, venue, symbol, found_ms) VALUES ($1,$2,$3,$4)
			 ON CONFLICT DO NOTHING`, userID, string(venue), string(sym), atMS); err != nil {
			return fmt.Errorf("store: history symbol: %w", err)
		}
	}
	return nil
}

// HistorySymbols is every market this account is known to have touched.
//
// Its own list and this terminal's ledger together. The ledger is a second
// witness at no cost: an order placed here names its market whatever the
// exchange's income history says.
func (s *Store) HistorySymbols(ctx context.Context, userID uuid.UUID, venue domain.Venue) ([]domain.Symbol, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT symbol FROM history_symbols WHERE user_id = $1 AND venue = $2
		 UNION SELECT symbol FROM orders WHERE user_id = $1 AND venue = $2
		 UNION SELECT symbol FROM fills WHERE user_id = $1 AND venue = $2
		 ORDER BY 1`, userID, string(venue))
	if err != nil {
		return nil, fmt.Errorf("store: history symbols: %w", err)
	}
	defer rows.Close()
	var out []domain.Symbol
	for rows.Next() {
		var sym string
		if err := rows.Scan(&sym); err != nil {
			return nil, err
		}
		if sym != "" {
			out = append(out, domain.Symbol(sym))
		}
	}
	return out, rows.Err()
}

// HistoryCoverage reads every span on file for one account.
func (s *Store) HistoryCoverage(ctx context.Context, userID uuid.UUID, venue domain.Venue) (Coverage, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT kind, symbol, from_ms, to_ms FROM history_coverage
		 WHERE user_id = $1 AND venue = $2`, userID, string(venue))
	if err != nil {
		return nil, fmt.Errorf("store: history coverage: %w", err)
	}
	defer rows.Close()
	out := Coverage{}
	for rows.Next() {
		var kind, sym string
		var iv Interval
		if err := rows.Scan(&kind, &sym, &iv.From, &iv.To); err != nil {
			return nil, err
		}
		if out[kind] == nil {
			out[kind] = map[domain.Symbol]Interval{}
		}
		out[kind][domain.Symbol(sym)] = iv
	}
	return out, rows.Err()
}

// SetHistoryCoverage replaces one span. The caller works out what it is; see
// account.nextSpan, which is where "contiguous" is decided.
func (s *Store) SetHistoryCoverage(ctx context.Context, userID uuid.UUID, venue domain.Venue,
	kind string, sym domain.Symbol, iv Interval) error {
	if iv.To < iv.From {
		return fmt.Errorf("store: a span that ends at %d before it starts at %d", iv.To, iv.From)
	}
	_, err := s.DB.ExecContext(ctx,
		`INSERT INTO history_coverage (user_id, venue, kind, symbol, from_ms, to_ms)
		 VALUES ($1,$2,$3,$4,$5,$6)
		 ON CONFLICT (user_id, venue, kind, symbol) DO UPDATE SET
		   from_ms = EXCLUDED.from_ms, to_ms = EXCLUDED.to_ms`,
		userID, string(venue), kind, string(sym), iv.From, iv.To)
	if err != nil {
		return fmt.Errorf("store: set history coverage: %w", err)
	}
	return nil
}

// HistoryCursor continues a page, newest first. Zero starts at the top.
type HistoryCursor struct {
	AtMS   int64
	Symbol domain.Symbol
	ID     string
}

// HistoryTrades pages executions with a time in [from, to], newest first, on
// one market or, with sym empty, on all of them.
func (s *Store) HistoryTrades(ctx context.Context, userID uuid.UUID, venue domain.Venue,
	sym domain.Symbol, from, to int64, after HistoryCursor, limit int) ([]domain.TradeRecord, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT symbol, trade_id, order_id, side, position_side,
		        price::text, qty::text, COALESCE(quote_qty::text, ''), COALESCE(commission::text, ''),
		        commission_asset, COALESCE(realized_pnl::text, ''), maker, at_ms, dir,
		        -- Whether the trade's order could only reduce a position, which is
		        -- how a close at exactly the entry price, realising nothing, is
		        -- told from an open. See domain.TradeDirection.
		        --
		        -- Asked of the page's own rows, after the LIMIT, and answered from
		        -- history_orders_order_idx. Asked of the whole table instead,
		        -- Postgres hashed every user's reduce-only orders on every page,
		        -- a cost that grew with the box rather than with the account. See
		        -- migrations/0022_history_indexes.sql.
		        EXISTS (SELECT 1 FROM history_orders o
		                WHERE o.user_id = t.user_id AND o.venue = t.venue
		                  AND o.symbol = t.symbol AND o.order_id = t.order_id
		                  AND (o.reduce_only OR o.close_position))
		 FROM (SELECT * FROM history_trades
		        WHERE user_id = $1 AND venue = $2 AND at_ms BETWEEN $3 AND $4
		          AND ($5 = 0 OR (at_ms, symbol, trade_id) < ($5, $6, $7))
		          AND ($9 = '' OR symbol = $9)
		        ORDER BY at_ms DESC, symbol DESC, trade_id DESC
		        LIMIT $8) t
		 ORDER BY at_ms DESC, symbol DESC, trade_id DESC`,
		userID, string(venue), from, to, after.AtMS, string(after.Symbol), after.ID, limit, string(sym))
	if err != nil {
		return nil, fmt.Errorf("store: history trades: %w", err)
	}
	defer rows.Close()
	var out []domain.TradeRecord
	for rows.Next() {
		var r domain.TradeRecord
		var sym, side string
		var reduces bool
		if err := rows.Scan(&sym, &r.ID, &r.OrderID, &side, &r.PositionSide, &r.Price, &r.Qty,
			&r.QuoteQty, &r.Commission, &r.CommissionAsset, &r.RealizedPnL, &r.Maker, &r.AtMS, &r.Dir, &reduces); err != nil {
			return nil, err
		}
		r.Symbol, r.Side = domain.Symbol(sym), domain.Side(side)
		if r.Dir == "" {
			r.Dir = domain.TradeDirection(r.Side, r.PositionSide, r.RealizedPnL, reduces)
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// HistoryOrders pages finished orders created in [from, to], newest first, on
// one market or, with sym empty, on all of them.
//
// Finished only: an order still resting is on the open orders tab, and its
// history row appears when the exchange says it is done.
func (s *Store) HistoryOrders(ctx context.Context, userID uuid.UUID, venue domain.Venue,
	sym domain.Symbol, from, to int64, after HistoryCursor, limit int) ([]domain.OrderRecord, error) {
	rows, err := s.DB.QueryContext(ctx,
		`SELECT kind, symbol, order_id, client_id, side, position_side, type, orig_type,
		        COALESCE(price::text, ''), COALESCE(avg_price::text, ''), COALESCE(trigger_price::text, ''),
		        working_type, COALESCE(orig_qty::text, ''), COALESCE(executed_qty::text, ''),
		        COALESCE(cum_quote::text, ''), status, time_in_force, reduce_only, close_position,
		        created_ms, updated_ms, actual_order_id
		 FROM history_orders
		 WHERE user_id = $1 AND venue = $2 AND final AND created_ms BETWEEN $3 AND $4
		   AND ($5 = 0 OR (created_ms, symbol, order_id) < ($5, $6, $7))
		   AND ($9 = '' OR symbol = $9)
		 ORDER BY created_ms DESC, symbol DESC, order_id DESC
		 LIMIT $8`,
		userID, string(venue), from, to, after.AtMS, string(after.Symbol), after.ID, limit, string(sym))
	if err != nil {
		return nil, fmt.Errorf("store: history orders: %w", err)
	}
	defer rows.Close()
	var out []domain.OrderRecord
	for rows.Next() {
		var r domain.OrderRecord
		var kind, sym, side string
		if err := rows.Scan(&kind, &sym, &r.ID, &r.ClientID, &side, &r.PositionSide, &r.Type, &r.OrigType,
			&r.Price, &r.AvgPrice, &r.TriggerPrice, &r.WorkingType, &r.OrigQty, &r.ExecutedQty,
			&r.CumQuote, &r.Status, &r.TimeInForce, &r.ReduceOnly, &r.ClosePosition,
			&r.CreatedMS, &r.UpdatedMS, &r.ActualOrderID); err != nil {
			return nil, err
		}
		r.Kind, r.Symbol, r.Side = domain.OrderKind(kind), domain.Symbol(sym), domain.Side(side)
		out = append(out, r)
	}
	return out, rows.Err()
}
