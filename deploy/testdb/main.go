// Command testdb prints a database URL for the tests that need Postgres: an
// awansi_test database in the desktop app's own server, created if it is not
// there yet, beside the ledger and never in it.
//
//	export AWANSI_TEST_DATABASE_URL="$(go run ./deploy/testdb)"
//	go test ./...
//
// The server must be running: the app or ./deploy/dev.sh starts it.
package main

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/efebzkurt/awansi/internal/desktop"
	"github.com/efebzkurt/awansi/internal/localdb"
	"github.com/jackc/pgx/v5"
)

const name = "awansi_test"

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "testdb:", err)
		os.Exit(1)
	}
}

func run() error {
	dir, err := desktop.Dir()
	if err != nil {
		return err
	}
	if err := desktop.LoadEnv(filepath.Join(dir, ".env.local")); err != nil {
		return err
	}
	pw := os.Getenv(desktop.EnvDBPassword)
	if pw == "" {
		return fmt.Errorf("no %s in %s: start ./deploy/dev.sh or the app once first", desktop.EnvDBPassword, dir)
	}
	admin := localdb.ForApp("", localdb.AppPort(), pw, nil)
	admin.Name = "postgres"
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, admin.URL())
	if err != nil {
		return fmt.Errorf("the app's Postgres does not answer on port %d; start ./deploy/dev.sh or the app: %w", admin.Port, err)
	}
	defer conn.Close(context.Background())
	var exists bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)`, name).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		if _, err := conn.Exec(ctx, "CREATE DATABASE "+name); err != nil {
			return err
		}
	}
	test := localdb.ForApp("", admin.Port, pw, nil)
	test.Name = name
	fmt.Println(test.URL())
	return nil
}
