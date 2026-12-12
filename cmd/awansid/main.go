// Command awansid is the trading terminal daemon: one venue feed, one websocket
// per browser tab, and the DEMO/LIVE gate between them.
//
// The server itself is package daemon; this is its flags, its version and its
// Ctrl+C.
package main

import (
	"context"
	"flag"
	"io/fs"
	"log/slog"
	"os"
	"os/signal"
	"path/filepath"
	"time"

	"github.com/efebzkurt/awansi/internal/daemon"
	"github.com/efebzkurt/awansi/internal/localdb"
	"github.com/efebzkurt/awansi/internal/version"
)

func main() {
	bind := flag.String("bind", "127.0.0.1:8787", "address to listen on")
	static := flag.String("static", "", "directory of built frontend to serve")
	authMode := flag.String("auth", daemon.AuthLocal,
		`"local" for the terminal with its owner's account, "none" for market data only`)
	origin := flag.String("origin", "",
		"extra origins allowed to use the terminal, comma separated; this daemon's own and the Vite dev server's are always allowed")
	sandbox := flag.Bool("sandbox", false,
		"route signed requests to each venue's testnet instead of the real exchange")
	sweep := flag.Duration("reconcile-every", 5*time.Minute,
		"how often to reconcile accounts that have no tab open; 0 turns it off")
	verbose := flag.Bool("v", false, "debug logging")
	appDB := flag.Bool("app-db", false,
		"run on the desktop app's own database and settings, starting its Postgres if it is not running")
	pgTxz := flag.String("postgres", filepath.Join("cmd", "awansi-desktop", "pgsql", localdb.Txz()),
		"with -app-db, the Postgres to unpack where the app has not yet, from deploy/fetch-postgres.sh")
	flag.Parse()

	level := slog.LevelInfo
	if *verbose {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))

	var page fs.FS
	if *static != "" {
		page = os.DirFS(*static)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	var db *localdb.DB
	if *appDB {
		var settings string
		var err error
		db, settings, err = openAppDB(ctx, *pgTxz, os.Stderr)
		if err != nil {
			log.Error("the app's database did not open", "err", err)
			os.Exit(1)
		}
		log.Info("on the app's database", "port", db.Port, "data", db.Data, "settings", settings)
	}
	err := daemon.Run(ctx, daemon.Config{
		Bind:           *bind,
		Page:           page,
		Auth:           *authMode,
		Origins:        *origin,
		Sandbox:        *sandbox,
		ReconcileEvery: *sweep,
		Version:        version.String(),
		Log:            log,
	})
	stop()
	// Stopped as the app stops it when it quits. A daemon killed instead
	// leaves it running, and the next start, the app's or this one's, uses it
	// as it is.
	if db != nil {
		if err := db.Stop(); err != nil {
			log.Warn("the app's database did not stop", "err", err)
		}
	}
	if err != nil {
		log.Error("refusing to start", "err", err)
		os.Exit(1)
	}
}
