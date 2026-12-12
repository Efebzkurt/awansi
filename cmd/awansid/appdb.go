package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/efebzkurt/awansi/internal/desktop"
	"github.com/efebzkurt/awansi/internal/localdb"
)

// openAppDB points this daemon at the desktop app's own ledger: it reads the
// app's settings file, the master key above all, and starts the app's
// Postgres if nothing has yet, so development runs on the same account the
// app does rather than on a copy that goes stale.
//
// The binaries are the app's, unpacked where it unpacks them; on a machine
// that has never run the app, txz is unpacked there first, the file
// deploy/fetch-postgres.sh writes. The settings are written as the app's
// first launch writes them when there are none, and a variable already set
// in the environment wins over the file, as it does for the app.
func openAppDB(ctx context.Context, txz string, out io.Writer) (*localdb.DB, string, error) {
	dir, err := desktop.Dir()
	if err != nil {
		return nil, "", fmt.Errorf("cannot find the app's settings folder: %w", err)
	}
	settings := filepath.Join(dir, ".env.local")
	if err := desktop.EnsureSettings(settings); err != nil {
		return nil, "", fmt.Errorf("could not write the settings in %s: %w", settings, err)
	}
	if err := desktop.LoadEnv(settings); err != nil {
		return nil, "", err
	}
	local, err := desktop.LocalDir()
	if err != nil {
		return nil, "", fmt.Errorf("cannot find the app's data folder: %w", err)
	}

	db := localdb.ForApp(local, localdb.AppPort(), os.Getenv(desktop.EnvDBPassword), out)
	if !localdb.Unpacked(db.Bin) {
		f, err := os.Open(txz)
		if errors.Is(err, os.ErrNotExist) {
			return nil, "", fmt.Errorf("Postgres is not unpacked in %s and %s is missing: run ./deploy/fetch-postgres.sh here", local, txz)
		}
		if err != nil {
			return nil, "", err
		}
		err = localdb.Unpack(f, db.Bin)
		f.Close()
		if err != nil {
			return nil, "", err
		}
	}
	if err := db.Start(ctx); err != nil {
		return nil, "", err
	}
	// The app's database, whatever else the environment names.
	if err := os.Setenv("AWANSI_DATABASE_URL", db.URL()); err != nil {
		_ = db.Stop()
		return nil, "", err
	}
	return db, settings, nil
}
