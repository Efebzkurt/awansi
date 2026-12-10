package store

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// ErrNoUser means the id does not name an account here yet.
var ErrNoUser = errors.New("store: no such user")

// User is the one person this terminal belongs to.
//
// The terminal runs on its owner's own machine, so there is no sign-in and no
// identity provider: the row is made on the first start and every request is
// its. It is still a row, and the order path still names it, because the
// ledger, the keys and the workspace are all kept per user, and one user is
// the case that shape already handles.
type User struct {
	ID uuid.UUID
	// SelectedVenue is empty when the user has not chosen one, which reads as
	// the default venue downstream.
	SelectedVenue string
	CreatedAt     time.Time
	LastSeenAt    time.Time
}

const userColumns = `id, COALESCE(selected_venue, ''), created_at, last_seen_at`

type rowScanner interface{ Scan(dest ...any) error }

func scanUser(row rowScanner) (User, error) {
	var u User
	if err := row.Scan(&u.ID, &u.SelectedVenue, &u.CreatedAt, &u.LastSeenAt); err != nil {
		return User{}, err
	}
	return u, nil
}

// localUserLock is the advisory lock LocalUser takes while it decides whether
// to make the row, so two first requests at once cannot make two.
const localUserLock = 0x617761_6e7369 // "awansi"

// LocalUser is the terminal's one user, made on first call.
//
// The oldest row when there are any, so a database that held accounts before
// keeps its first one, with its keys and its ledger, rather than starting over
// beside it. Otherwise one row, made here.
func (s *Store) LocalUser(ctx context.Context) (User, error) {
	tx, err := s.DB.BeginTx(ctx, nil)
	if err != nil {
		return User{}, fmt.Errorf("store: local user: %w", err)
	}
	defer tx.Rollback()
	if _, err := tx.ExecContext(ctx, `SELECT pg_advisory_xact_lock($1)`, int64(localUserLock)); err != nil {
		return User{}, fmt.Errorf("store: local user: %w", err)
	}
	u, err := scanUser(tx.QueryRowContext(ctx,
		`SELECT `+userColumns+` FROM users ORDER BY created_at, id LIMIT 1`))
	if errors.Is(err, sql.ErrNoRows) {
		u, err = scanUser(tx.QueryRowContext(ctx,
			`INSERT INTO users DEFAULT VALUES RETURNING `+userColumns))
	}
	if err != nil {
		return User{}, fmt.Errorf("store: local user: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return User{}, fmt.Errorf("store: local user: %w", err)
	}
	return u, nil
}

// User reads one account.
func (s *Store) User(ctx context.Context, id uuid.UUID) (User, error) {
	u, err := scanUser(s.DB.QueryRowContext(ctx,
		`SELECT `+userColumns+` FROM users WHERE id = $1`, id))
	if errors.Is(err, sql.ErrNoRows) {
		return User{}, ErrNoUser
	}
	if err != nil {
		return User{}, fmt.Errorf("store: user: %w", err)
	}
	return u, nil
}

// TouchUser records activity, at most once every interval.
//
// Rate-limited in SQL because every request carries a token: writing on each
// one would turn a read-only page view into a write, and a busy terminal makes
// several requests a second.
func (s *Store) TouchUser(ctx context.Context, id uuid.UUID, interval time.Duration) error {
	_, err := s.DB.ExecContext(ctx,
		`UPDATE users SET last_seen_at = now()
		  WHERE id = $1 AND last_seen_at < now() - $2::interval`,
		id, interval.String())
	return err
}

// SetSelectedVenue records which exchange the terminal is pointed at.
func (s *Store) SetSelectedVenue(ctx context.Context, userID uuid.UUID, venue string) error {
	var v any
	if venue != "" {
		v = venue
	}
	_, err := s.DB.ExecContext(ctx, `UPDATE users SET selected_venue = $2 WHERE id = $1`, userID, v)
	return err
}

// MaxWorkspace is the biggest arrangement this will store.
//
// Generous for what it holds, a palette, a set of indicator settings per pane,
// a watchlist of a few dozen rows, and small enough that a client bug looping
// on save cannot fill the database with one account's preferences.
const MaxWorkspace = 64 << 10

// Workspace is how this account has arranged the terminal, or nil for one that
// never has. Opaque here on purpose: the browser is the only thing that reads
// it, and every field in it is a preference whose loss costs nothing.
func (s *Store) Workspace(ctx context.Context, userID uuid.UUID) (json.RawMessage, error) {
	var doc []byte
	err := s.DB.QueryRowContext(ctx,
		`SELECT workspace FROM users WHERE id = $1`, userID).Scan(&doc)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNoUser
	}
	if err != nil {
		return nil, fmt.Errorf("store: workspace: %w", err)
	}
	return json.RawMessage(doc), nil
}

// SaveWorkspace records the arrangement. A nil or empty document clears it,
// which is what "put it back to the defaults" means from the browser.
func (s *Store) SaveWorkspace(ctx context.Context, userID uuid.UUID, doc json.RawMessage) error {
	if len(doc) > MaxWorkspace {
		return fmt.Errorf("store: workspace: %d bytes is over the limit", len(doc))
	}
	var v any
	if len(doc) > 0 {
		if !json.Valid(doc) {
			return errors.New("store: workspace: not json")
		}
		v = []byte(doc)
	}
	_, err := s.DB.ExecContext(ctx,
		`UPDATE users SET workspace = $2 WHERE id = $1`, userID, v)
	return err
}

func truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n]
}
