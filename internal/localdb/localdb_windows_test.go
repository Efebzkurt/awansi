package localdb

import (
	"context"
	"net"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5"
)

// The binaries a desktop build carries, fetched by deploy/fetch-postgres.sh.
const txzPath = "../../cmd/awansi-desktop/pgsql/postgres-windows-x86_64.txz"

func freePort(t *testing.T) int {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer ln.Close()
	return ln.Addr().(*net.TCPAddr).Port
}

// The bundled Postgres comes up from nothing, keeps what was written to it
// across a stop and a start, and a server left running by an app that did
// not stop it is picked up rather than started twice.
func TestTheBundledPostgresRunsAndKeepsItsData(t *testing.T) {
	f, err := os.Open(txzPath)
	if err != nil {
		t.Skip("no bundled Postgres; run ./deploy/fetch-postgres.sh")
	}
	defer f.Close()
	dir := t.TempDir()
	bin := filepath.Join(dir, "postgres")
	if err := Unpack(f, bin); err != nil {
		t.Fatal(err)
	}

	db := &DB{
		Bin: bin, Data: filepath.Join(dir, "data"), Log: filepath.Join(dir, "pg.log"),
		Port: freePort(t), User: "awansi", Password: "a pw with spaces", Name: "awansi",
	}
	ctx := context.Background()
	if err := db.Start(ctx); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Stop() })

	write := func(sql string) {
		t.Helper()
		c, err := pgx.Connect(ctx, db.URL())
		if err != nil {
			t.Fatal(err)
		}
		defer c.Close(ctx)
		if _, err := c.Exec(ctx, sql); err != nil {
			t.Fatal(err)
		}
	}
	write(`CREATE TABLE kept (v text); INSERT INTO kept VALUES ('still here')`)

	// Left running, as after a crash: a second Start finds it and uses it.
	again := *db
	again.started = false
	if err := again.Start(ctx); err != nil {
		t.Fatalf("a server already running was not picked up: %v", err)
	}

	if err := db.Stop(); err != nil {
		t.Fatal(err)
	}
	if err := db.Start(ctx); err != nil {
		t.Fatal(err)
	}
	c, err := pgx.Connect(ctx, db.URL())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(ctx)
	var v string
	if err := c.QueryRow(ctx, `SELECT v FROM kept`).Scan(&v); err != nil || v != "still here" {
		t.Fatalf("after a restart: %q, %v", v, err)
	}

	// The password is asked for: the wrong one is refused.
	wrong := *db
	wrong.Password = "wrong"
	if c, err := pgx.Connect(ctx, wrong.URL()); err == nil {
		c.Close(ctx)
		t.Fatal("the wrong password was let in")
	}
}
