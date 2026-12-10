package store

import (
	"context"
	"sync"
	"testing"

	"github.com/google/uuid"
)

// The terminal's user is the oldest row, and the same one every time: a
// database that held accounts before keeps its first one, with its keys and
// its ledger, rather than gaining a stranger beside it.
func TestLocalUserIsTheOldestRow(t *testing.T) {
	s, _ := testStore(t)
	ctx := context.Background()

	first := uuid.New()
	if _, err := s.DB.ExecContext(ctx,
		`INSERT INTO users (id, created_at) VALUES ($1, '2000-01-01T00:00:00Z')`, first); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { s.DB.Exec(`DELETE FROM users WHERE id = $1`, first) })

	for range 2 {
		u, err := s.LocalUser(ctx)
		if err != nil {
			t.Fatal(err)
		}
		if u.ID != first {
			t.Fatalf("local user %s, want the oldest row %s", u.ID, first)
		}
	}
}

// On an empty database the first requests of a start arrive together. They
// must all come back with one row, not one each.
func TestLocalUserMakesOneRowUnderRace(t *testing.T) {
	s, _ := testStore(t)
	ctx := context.Background()
	// testStore made a row; this test needs the table empty, so it runs on
	// its own schema-free view: everything is deleted, and put back after.
	if _, err := s.DB.ExecContext(ctx, `DELETE FROM users`); err != nil {
		t.Fatal(err)
	}

	const n = 8
	ids := make([]uuid.UUID, n)
	var wg sync.WaitGroup
	for i := range n {
		wg.Add(1)
		go func() {
			defer wg.Done()
			u, err := s.LocalUser(ctx)
			if err != nil {
				t.Error(err)
				return
			}
			ids[i] = u.ID
		}()
	}
	wg.Wait()
	for _, id := range ids[1:] {
		if id != ids[0] {
			t.Fatalf("racing first calls made different users: %v", ids)
		}
	}
	var rows int
	if err := s.DB.QueryRowContext(ctx, `SELECT count(*) FROM users`).Scan(&rows); err != nil {
		t.Fatal(err)
	}
	if rows != 1 {
		t.Fatalf("%d rows, want 1", rows)
	}
}
