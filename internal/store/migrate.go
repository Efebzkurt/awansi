package store

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"io/fs"
	"sort"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// migrateLockKey is the advisory-lock id migrations serialise on. Any constant
// works so long as nothing else in the database picks the same one.
const migrateLockKey = 0x7462645F6D6967 // "tbd_mig"

// Migrate applies every migration not yet recorded, in filename order.
//
// A library was considered and skipped. The whole mechanism is the sixty lines
// below, and the project's dependency floor is two packages, adding a
// migration framework to run numbered files in order would be the largest
// dependency here doing the smallest job.
//
// Two properties earn their complexity:
//
//   - Everything runs on one pinned connection holding a session-level advisory
//     lock, so two daemons starting at once cannot both decide a migration is
//     unapplied and race to apply it. Postgres hands the lock to one of them and
//     the other waits, then finds nothing to do.
//   - Each migration runs inside its own transaction together with the row that
//     records it, so a failure half way leaves neither the schema change nor the
//     claim that it happened. Postgres has transactional DDL; this is the payoff.
func Migrate(ctx context.Context, db *sql.DB) error {
	// A pinned connection, because an advisory lock belongs to the session that
	// took it. Taken from the pool, it would be released onto a different
	// connection than the one that holds it.
	conn, err := db.Conn(ctx)
	if err != nil {
		return fmt.Errorf("migrate: conn: %w", err)
	}
	defer conn.Close()

	if _, err := conn.ExecContext(ctx, `SELECT pg_advisory_lock($1)`, migrateLockKey); err != nil {
		return fmt.Errorf("migrate: lock: %w", err)
	}
	defer func() {
		// Best effort: closing the connection drops the lock anyway.
		_, _ = conn.ExecContext(context.WithoutCancel(ctx),
			`SELECT pg_advisory_unlock($1)`, migrateLockKey)
	}()

	if _, err := conn.ExecContext(ctx, `
		CREATE TABLE IF NOT EXISTS schema_migrations (
			version TEXT PRIMARY KEY,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
		)`); err != nil {
		return fmt.Errorf("migrate: bootstrap: %w", err)
	}

	names, err := migrationNames()
	if err != nil {
		return err
	}

	applied := make(map[string]bool)
	rows, err := conn.QueryContext(ctx, `SELECT version FROM schema_migrations`)
	if err != nil {
		return fmt.Errorf("migrate: read applied: %w", err)
	}
	for rows.Next() {
		var v string
		if err := rows.Scan(&v); err != nil {
			rows.Close()
			return err
		}
		applied[v] = true
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return err
	}
	rows.Close()

	for _, name := range names {
		if applied[name] {
			continue
		}
		body, err := migrationFS.ReadFile("migrations/" + name)
		if err != nil {
			return fmt.Errorf("migrate: read %s: %w", name, err)
		}
		tx, err := conn.BeginTx(ctx, nil)
		if err != nil {
			return fmt.Errorf("migrate: begin %s: %w", name, err)
		}
		if _, err := tx.ExecContext(ctx, string(body)); err != nil {
			tx.Rollback()
			return fmt.Errorf("migrate: apply %s: %w", name, err)
		}
		if _, err := tx.ExecContext(ctx,
			`INSERT INTO schema_migrations (version) VALUES ($1)`, name); err != nil {
			tx.Rollback()
			return fmt.Errorf("migrate: record %s: %w", name, err)
		}
		if err := tx.Commit(); err != nil {
			return fmt.Errorf("migrate: commit %s: %w", name, err)
		}
	}
	return nil
}

func migrationNames() ([]string, error) {
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return nil, err
	}
	out := make([]string, 0, len(entries))
	for _, e := range entries {
		if !e.IsDir() {
			out = append(out, e.Name())
		}
	}
	// Lexical order is the apply order, which is why the files are zero-padded.
	sort.Strings(out)
	return out, nil
}
