// Package store is the terminal's Postgres persistence: users, their sessions,
// their encrypted exchange credentials, and the orders and fills those
// credentials produced.
//
// Everything here is per user, and every query says so. A row is never fetched
// by its own id alone, the user id is always in the WHERE clause, even when
// the id is a uuid nobody could guess. That is the tenant boundary at the SQL
// layer; the AAD binding in internal/secrets is the second, independent one
// behind it, so a mistake here does not become an account compromise.
package store

import (
	"context"
	"database/sql"
	"fmt"
	"time"

	_ "github.com/jackc/pgx/v5/stdlib"
)

type Store struct{ DB *sql.DB }

// Open connects and verifies the connection before returning.
//
// database/sql dials lazily, so without the ping a misconfigured DSN would be
// reported at the first request rather than at startup, which for a daemon
// that must refuse to start without a database is the wrong end of the run.
func Open(ctx context.Context, dsn string) (*Store, error) {
	if dsn == "" {
		return nil, fmt.Errorf("store: DATABASE_URL is empty")
	}
	db, err := sql.Open("pgx", dsn)
	if err != nil {
		return nil, fmt.Errorf("store: open: %w", err)
	}
	db.SetMaxOpenConns(25)
	db.SetMaxIdleConns(5)
	db.SetConnMaxLifetime(time.Hour)

	pingCtx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	if err := db.PingContext(pingCtx); err != nil {
		db.Close()
		return nil, fmt.Errorf("store: ping: %w", err)
	}
	return &Store{DB: db}, nil
}

func (s *Store) Close() error { return s.DB.Close() }
