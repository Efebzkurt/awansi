package main

import (
	"context"
	"io"
	"net"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/efebzkurt/awansi/internal/desktop"
	"github.com/efebzkurt/awansi/internal/localdb"
	"github.com/jackc/pgx/v5"
)

// On a machine that has never run the app, -app-db writes the app's
// settings, unpacks and starts its Postgres in the app's folders, and points
// the daemon at it; started again, it finds the same database and the same
// master key, as the app itself would.
func TestAppDBOpensTheAppsOwnDatabase(t *testing.T) {
	txz, err := filepath.Abs(filepath.Join("..", "awansi-desktop", "pgsql", localdb.Txz()))
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(txz); err != nil {
		t.Skip("no Postgres fetched; run ./deploy/fetch-postgres.sh")
	}
	home := t.TempDir()
	t.Setenv("APPDATA", filepath.Join(home, "Roaming"))
	t.Setenv("LOCALAPPDATA", filepath.Join(home, "Local"))
	t.Setenv(desktop.EnvMasterKey, "")
	os.Unsetenv(desktop.EnvMasterKey)
	t.Setenv(desktop.EnvDBPassword, "")
	os.Unsetenv(desktop.EnvDBPassword)
	t.Setenv("AWANSI_DATABASE_URL", "postgres://someone@db.example/elsewhere")
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	t.Setenv(localdb.EnvAppPort, strconv.Itoa(port))

	ctx := context.Background()
	db, settings, err := openAppDB(ctx, txz, io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db.Stop() })

	if want := filepath.Join(home, "Roaming", "Awansi", ".env.local"); settings != want {
		t.Fatalf("settings %s, want %s", settings, want)
	}
	if want := filepath.Join(home, "Local", "Awansi", "db"); db.Data != want {
		t.Fatalf("data %s, want %s", db.Data, want)
	}
	key := os.Getenv(desktop.EnvMasterKey)
	if key == "" {
		t.Fatal("no master key was loaded from the new settings")
	}
	if got := os.Getenv("AWANSI_DATABASE_URL"); got != db.URL() {
		t.Fatalf("the daemon is pointed at %s, not the app's %s", got, db.URL())
	}
	c, err := pgx.Connect(ctx, db.URL())
	if err != nil {
		t.Fatal(err)
	}
	_, err = c.Exec(ctx, "CREATE TABLE kept (v int); INSERT INTO kept VALUES (7)")
	c.Close(ctx)
	if err != nil {
		t.Fatal(err)
	}

	// Stopped, the environment cleared as a new process would find it, and
	// opened again: the same settings and the same rows.
	if err := db.Stop(); err != nil {
		t.Fatal(err)
	}
	os.Unsetenv(desktop.EnvMasterKey)
	os.Unsetenv(desktop.EnvDBPassword)
	db2, _, err := openAppDB(ctx, filepath.Join(home, "no-such.txz"), io.Discard)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = db2.Stop() })
	if os.Getenv(desktop.EnvMasterKey) != key {
		t.Fatal("a second start changed the master key")
	}
	c, err = pgx.Connect(ctx, db2.URL())
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close(ctx)
	var v int
	if err := c.QueryRow(ctx, "SELECT v FROM kept").Scan(&v); err != nil || v != 7 {
		t.Fatalf("the row is gone: %v %d", err, v)
	}
}
