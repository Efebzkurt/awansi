package localdb

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"net/url"
	"os"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/efebzkurt/awansi/internal/store"
)

// freshDB creates an empty database beside the one AWANSI_TEST_DATABASE_URL
// names, with every migration applied, and drops it when the test ends.
func freshDB(t *testing.T, base string) string {
	t.Helper()
	ctx := context.Background()
	admin, err := pgx.Connect(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	b := make([]byte, 4)
	_, _ = rand.Read(b)
	name := "awansi_import_" + hex.EncodeToString(b)
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		c, err := pgx.Connect(context.Background(), base)
		if err == nil {
			_, _ = c.Exec(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
			c.Close(context.Background())
		}
	})
	u, _ := url.Parse(base)
	u.Path = "/" + name
	st, err := store.Open(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()
	if err := store.Migrate(ctx, st.DB); err != nil {
		t.Fatal(err)
	}
	return u.String()
}

func execSQL(t *testing.T, dsn, sql string, args ...any) {
	t.Helper()
	c, err := pgx.Connect(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())
	if _, err := c.Exec(context.Background(), sql, args...); err != nil {
		t.Fatal(err)
	}
}

func scalar[T any](t *testing.T, dsn, sql string) T {
	t.Helper()
	c, err := pgx.Connect(context.Background(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(context.Background())
	var v T
	if err := c.QueryRow(context.Background(), sql).Scan(&v); err != nil {
		t.Fatal(err)
	}
	return v
}

// The ledger moves whole: every row, a fill whose user arrives in a later
// table than it, and the fill numbering, which carries on from where the old
// database left it rather than starting again at 1.
func TestImportCarriesTheWholeLedger(t *testing.T) {
	base := os.Getenv("AWANSI_TEST_DATABASE_URL")
	if base == "" {
		t.Skip("AWANSI_TEST_DATABASE_URL is not set")
	}
	src, dst := freshDB(t, base), freshDB(t, base)

	const user = "0b1e5c2a-7d4f-4a61-9e3b-5c8f2d7a9e14"
	execSQL(t, src, `INSERT INTO users (id) VALUES ($1)`, user)
	for i := 0; i < 3; i++ {
		execSQL(t, src, `INSERT INTO fills (user_id, venue, symbol, venue_trade_id, side, price, qty, at_ms)
			VALUES ($1, 'propr', 'BTCUSDC', $2, 'buy', 47500.5, 0.00208, 1797000000000)`, user, "t"+string(rune('a'+i)))
	}
	execSQL(t, src, `DELETE FROM fills WHERE venue_trade_id = 'tc'`)

	got, err := Import(context.Background(), src, dst)
	if err != nil {
		t.Fatal(err)
	}
	if got["users"] != 1 || got["fills"] != 2 {
		t.Fatalf("imported %v, want 1 user and 2 fills", got)
	}
	if same := scalar[bool](t, dst, `SELECT price = 47500.5 AND qty = 0.00208 FROM fills WHERE venue_trade_id = 'ta'`); !same {
		t.Fatal("the price or size changed on the way")
	}
	if next := scalar[int64](t, dst, `SELECT nextval('fills_id_seq')`); next != 4 {
		t.Fatalf("the next fill would be %d, want 4: the numbering did not carry over", next)
	}
}

// An import goes only into an empty database, so running it twice cannot
// put a fill in the ledger twice.
func TestImportRefusesADatabaseWithRows(t *testing.T) {
	base := os.Getenv("AWANSI_TEST_DATABASE_URL")
	if base == "" {
		t.Skip("AWANSI_TEST_DATABASE_URL is not set")
	}
	src, dst := freshDB(t, base), freshDB(t, base)
	execSQL(t, src, `INSERT INTO users DEFAULT VALUES`)
	if _, err := Import(context.Background(), src, dst); err != nil {
		t.Fatal(err)
	}
	_, err := Import(context.Background(), src, dst)
	if err == nil || !strings.Contains(err.Error(), "already holds rows") {
		t.Fatalf("a second import: %v, want a refusal", err)
	}
	if n := scalar[int64](t, dst, `SELECT count(*) FROM users`); n != 1 {
		t.Fatalf("%d users after the refused import, want 1", n)
	}
}

// Tables of two shapes are not copied into each other.
func TestImportRefusesDatabasesAtDifferentMigrations(t *testing.T) {
	base := os.Getenv("AWANSI_TEST_DATABASE_URL")
	if base == "" {
		t.Skip("AWANSI_TEST_DATABASE_URL is not set")
	}
	src, dst := freshDB(t, base), freshDB(t, base)
	execSQL(t, dst, `DELETE FROM schema_migrations WHERE version = (SELECT max(version) FROM schema_migrations)`)
	_, err := Import(context.Background(), src, dst)
	if err == nil || !strings.Contains(err.Error(), "different migrations") {
		t.Fatalf("err = %v, want a refusal naming the migrations", err)
	}
}
