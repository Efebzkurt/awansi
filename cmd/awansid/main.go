// Command awansid is the trading terminal daemon: one venue feed, one websocket
// per browser tab, and the DEMO/LIVE gate between them.
package main

import (
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/armed"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/server"
)

const (
	authNone  = "none"
	authLocal = "local"
)

// number is the version this terminal answers with, and it is bumped by hand.
//
// A file rather than a constant so that release tooling and the binary read
// the same digits, and beside main.go rather than at the repo root because go:embed
// cannot reach out of its own package. Patch for a fix, minor for a feature,
// major when the terminal stops being the thing it was.
//
//go:embed VERSION
var number string

// release is what a release build stamps at link time:
//
//	-ldflags "-X main.release=1.0.0"
//
// Empty everywhere else, and that emptiness is the whole point: a binary built
// from a checkout says 1.0.0-dev, and a release says 1.0.0. Two terminals that
// look identical are then two terminals you can tell apart by looking at the
// corner of either.
var release = ""

// version is the two of those resolved, once.
func version() string {
	if r := strings.TrimSpace(release); r != "" {
		return r
	}
	return strings.TrimSpace(number) + "-dev"
}

func main() {
	bind := flag.String("bind", "127.0.0.1:8787", "address to listen on")
	static := flag.String("static", "", "directory of built frontend to serve")
	authMode := flag.String("auth", authLocal,
		`"local" for the terminal with its owner's account, "none" for market data only`)
	origin := flag.String("origin", "",
		"extra origins allowed to use the terminal, comma separated; this daemon's own and the Vite dev server's are always allowed")
	sandbox := flag.Bool("sandbox", false,
		"route signed requests to each venue's testnet instead of the real exchange")
	sweep := flag.Duration("reconcile-every", 5*time.Minute,
		"how often to reconcile accounts that have no tab open; 0 turns it off")
	verbose := flag.Bool("v", false, "debug logging")
	flag.Parse()

	level := slog.LevelInfo
	if *verbose {
		level = slog.LevelDebug
	}
	log := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{Level: level}))

	if err := validateBind(*bind, *authMode); err != nil {
		log.Error("refusing to start", "err", err)
		os.Exit(1)
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	// Feeds are created on demand, one per symbol a tab asks for, and closed
	// once nothing has wanted them for a while. Nothing is fed at startup:
	// which symbols matter is the browser's decision, not a launch flag's.
	// Every venue this terminal can read. Market data is public, so one set of
	// adapters is shared by every feed and every user; the private half lives
	// in internal/account, keyed by user id, and the two never mix.
	//
	// Propr is among them on a daemon with an account, and it has to be
	// switched on before the list is built.
	if *authMode == authLocal {
		domain.EnablePropr()
	}
	markets := venues.All()
	reg := feed.NewRegistry(ctx, markets, log)

	// The watchlist's prices, and the price every order is sized against: one
	// socket per venue carrying every market's last trade.
	//
	// Started here rather than on demand, unlike the feeds above. There is one
	// for the whole daemon however many tabs are open, it holds nothing per
	// symbol until a tab asks, and the panel it serves is on screen from the
	// first paint.
	boards := make(map[domain.Venue]*feed.Board, len(markets))
	for venue, market := range markets {
		b := feed.NewBoard(market, log)
		boards[venue] = b
		go func(v domain.Venue, b *feed.Board) {
			if err := b.Run(ctx); err != nil && ctx.Err() == nil {
				log.Error("board", "venue", v, "err", err)
			}
		}(venue, b)
	}

	// The mark on open positions nobody is charting, on the venues that serve
	// it on a socket of its own. See feed.NewMarkBoard.
	marks := make(map[domain.Venue]*feed.Board, len(markets))
	for venue, market := range markets {
		b := feed.NewMarkBoard(market, log)
		if b == nil {
			continue
		}
		marks[venue] = b
		go func(v domain.Venue, b *feed.Board) {
			if err := b.Run(ctx); err != nil && ctx.Err() == nil {
				log.Error("mark board", "venue", v, "err", err)
			}
		}(venue, b)
	}

	srv := server.New(reg, boards, log)
	srv.SetMarkBoards(marks)
	srv.SetVersion(version())

	// The account, when asked for. Must be attached before Handler is built:
	// the route table and the origin checks depend on whether this terminal
	// has one.
	if *authMode == authLocal {
		prices := make(map[domain.Venue]armed.Prices, len(boards))
		for v, b := range boards {
			prices[v] = b
		}
		a, closeStore, err := setupAuth(ctx, *bind, *origin, *sandbox, *sweep, prices, log)
		if err != nil {
			log.Error("refusing to start", "err", err)
			os.Exit(1)
		}
		defer closeStore()
		srv.SetAuth(a)
		srv.EnablePropr()
	}

	httpSrv := &http.Server{
		Addr:              *bind,
		Handler:           srv.Handler(*static),
		ReadHeaderTimeout: 10 * time.Second,
	}

	go func() {
		<-ctx.Done()
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutCtx)
	}()

	// No mode to report any more. Every order this daemon accepts goes to an
	// exchange; what decides whether one is accepted is the per-account lock,
	// which is off until its owner turns it off.
	log.Info("terminal listening", "bind", *bind, "auth", *authMode)
	if *static == "" {
		log.Info("no --static given; run the Vite dev server for the UI")
	}

	if err := httpSrv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Error("http server", "err", err)
		os.Exit(1)
	}
}

// validateBind keeps the terminal on this machine.
//
// There is no sign-in in front of the order routes: whoever can reach the
// port is the owner. So the daemon listens on loopback only, in either mode,
// and an unknown mode is refused rather than read as one of the two, so a
// typo cannot slip past the check.
func validateBind(bind, auth string) error {
	switch auth {
	case authNone, authLocal:
	default:
		return fmt.Errorf("unknown --auth %q; use %q or %q", auth, authLocal, authNone)
	}

	host, _, err := net.SplitHostPort(bind)
	if err != nil {
		return fmt.Errorf("bad --bind %q: %w", bind, err)
	}
	if host == "" {
		return fmt.Errorf("--bind %q listens on every interface; "+
			"anyone who could reach this port could trade. Use 127.0.0.1", bind)
	}
	if !isLoopback(host) {
		return fmt.Errorf("--bind %q is not loopback; "+
			"anyone who could reach this port could trade. Use 127.0.0.1", bind)
	}
	return nil
}
