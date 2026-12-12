package localdb

import (
	"context"
	"errors"
	"fmt"
	"io"
	"slices"

	"github.com/jackc/pgx/v5"
)

// Imported is what Import copied: rows per table.
type Imported map[string]int64

// Import copies every row of the ledger at src into the one at dst, for a
// terminal moving from the Docker database to the one the desktop app
// carries.
//
// Both must have had the same migrations applied, so the tables are the same
// shape, and dst must hold no rows yet: an import never merges, so running it
// twice cannot duplicate a fill. The copy is one transaction on dst, with
// foreign keys left unchecked, since every row was valid where it came from,
// and the sequences are carried over so the next row numbers where the old
// database would have.
func Import(ctx context.Context, srcURL, dstURL string) (Imported, error) {
	src, err := pgx.Connect(ctx, srcURL)
	if err != nil {
		return nil, fmt.Errorf("the old database: %w", err)
	}
	defer src.Close(context.Background())
	dst, err := pgx.Connect(ctx, dstURL)
	if err != nil {
		return nil, fmt.Errorf("the new database: %w", err)
	}
	defer dst.Close(context.Background())

	from, err := texts(ctx, src, `SELECT version FROM schema_migrations ORDER BY 1`)
	if err != nil {
		return nil, fmt.Errorf("the old database has no migrations table: %w", err)
	}
	to, err := texts(ctx, dst, `SELECT version FROM schema_migrations ORDER BY 1`)
	if err != nil {
		return nil, fmt.Errorf("the new database has no migrations table: %w", err)
	}
	if !slices.Equal(from, to) {
		return nil, fmt.Errorf("the two databases are at different migrations (%d and %d); start the old terminal once with this version first", len(from), len(to))
	}

	tables, err := texts(ctx, src, `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations' ORDER BY 1`)
	if err != nil {
		return nil, err
	}
	for _, t := range tables {
		var any bool
		if err := dst.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM `+pgx.Identifier{t}.Sanitize()+`)`).Scan(&any); err != nil {
			return nil, fmt.Errorf("the new database lacks %s: %w", t, err)
		}
		if any {
			return nil, fmt.Errorf("the new database already holds rows in %s; an import only goes into an empty one", t)
		}
	}

	tx, err := dst.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(context.Background())
	// Rows go in table by table, in name order, so a row can arrive before
	// the one it refers to. Replica mode leaves the foreign keys unchecked
	// for this transaction; every row was valid where it came from.
	if _, err := tx.Exec(ctx, `SET LOCAL session_replication_role = replica`); err != nil {
		return nil, err
	}

	out := Imported{}
	for _, t := range tables {
		cols, err := columns(ctx, src, t)
		if err != nil {
			return nil, err
		}
		n, err := copyTable(ctx, src, tx.Conn(), t, cols)
		if err != nil {
			return nil, fmt.Errorf("copying %s: %w", t, err)
		}
		out[t] = n
	}

	seqs, err := src.Query(ctx, `SELECT sequencename, last_value FROM pg_sequences WHERE schemaname = 'public' AND last_value IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	type seq struct {
		name string
		last int64
	}
	var all []seq
	for seqs.Next() {
		var s seq
		if err := seqs.Scan(&s.name, &s.last); err != nil {
			seqs.Close()
			return nil, err
		}
		all = append(all, s)
	}
	seqs.Close()
	if err := seqs.Err(); err != nil {
		return nil, err
	}
	for _, s := range all {
		if _, err := tx.Exec(ctx, `SELECT setval($1::regclass, $2, true)`, pgx.Identifier{s.name}.Sanitize(), s.last); err != nil {
			return nil, fmt.Errorf("sequence %s: %w", s.name, err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return out, nil
}

// copyTable streams one table from src to dst in Postgres' binary COPY
// format, which both ends read the same since they are the same major
// version.
func copyTable(ctx context.Context, src, dst *pgx.Conn, table string, cols []string) (int64, error) {
	list := ""
	for i, c := range cols {
		if i > 0 {
			list += ", "
		}
		list += pgx.Identifier{c}.Sanitize()
	}
	name := pgx.Identifier{table}.Sanitize()

	r, w := io.Pipe()
	read := make(chan error, 1)
	go func() {
		_, err := src.PgConn().CopyTo(ctx, w, "COPY "+name+" ("+list+") TO STDOUT (FORMAT binary)")
		w.CloseWithError(err)
		read <- err
	}()
	tag, err := dst.PgConn().CopyFrom(ctx, r, "COPY "+name+" ("+list+") FROM STDIN (FORMAT binary)")
	r.CloseWithError(err)
	if rerr := <-read; rerr != nil && !errors.Is(rerr, io.ErrClosedPipe) {
		return 0, rerr
	}
	if err != nil {
		return 0, err
	}
	return tag.RowsAffected(), nil
}

// columns is a table's stored columns in their order, leaving out generated
// ones, which COPY cannot write.
func columns(ctx context.Context, conn *pgx.Conn, table string) ([]string, error) {
	return texts(ctx, conn, `SELECT column_name FROM information_schema.columns
		WHERE table_schema = 'public' AND table_name = $1 AND is_generated = 'NEVER'
		ORDER BY ordinal_position`, table)
}

func texts(ctx context.Context, conn *pgx.Conn, sql string, args ...any) ([]string, error) {
	rows, err := conn.Query(ctx, sql, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
