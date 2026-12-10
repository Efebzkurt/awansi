package store

import "context"

// RowCounts is how many rows each of the tables that matter holds, in a fixed
// order, for a quick look at what a database has in it.
func (s *Store) RowCounts(ctx context.Context) ([]struct {
	Table string
	Rows  int
	Err   error
}, error) {
	tables := []string{"orders", "fills", "users", "exchange_credentials"}
	out := make([]struct {
		Table string
		Rows  int
		Err   error
	}, len(tables))
	for i, t := range tables {
		out[i].Table = t
		// The names are the literal list above, never input.
		out[i].Err = s.DB.QueryRowContext(ctx, `SELECT count(*) FROM `+t).Scan(&out[i].Rows)
	}
	return out, nil
}
