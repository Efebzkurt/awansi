// Package daemon is the trading terminal's server: one venue feed, one
// websocket per tab, and the account behind them, assembled and run.
//
// It is a package rather than the body of cmd/awansid so that two programs
// can run the same server: awansid, which parses flags and runs it until
// Ctrl+C, and the desktop app, which runs it inside its own process and
// shows it in a window. Neither does any wiring of its own.
package daemon

import (
	"context"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"net"
	"net/http"
	"time"

	"github.com/efebzkurt/awansi/internal/armed"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/venues"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/server"
)

// The two ways the terminal runs.
const (
	// AuthLocal is the terminal with its owner's account: the database, the
	// keys and the order routes.
	AuthLocal = "local"
	// AuthNone is market data only: no database, no account, no orders.
	AuthNone = "none"
)

// Config is everything Run needs to know. The zero value of each optional
// field is what awansid does with its flag left out.
type Config struct {
	// Bind is the loopback address to listen on, such as 127.0.0.1:8787.
	Bind string
	// Page is the built frontend to serve: a directory on disk for awansid's
	// --static, the copy inside the binary for the desktop app. Nil serves
	// none, for the Vite dev server to draw the page.
	Page fs.FS
	// Auth is AuthLocal or AuthNone.
	Auth string
	// Origins is extra origins allowed to use the terminal, comma separated.
	// This daemon's own and the Vite dev server's are always allowed.
	Origins string
	// Sandbox routes signed requests to each venue's testnet.
	Sandbox bool
	// ReconcileEvery is how often accounts with no tab open are reconciled;
	// 0 turns it off.
	ReconcileEvery time.Duration
	// Version is what the terminal answers with in its corner.
	Version string
	// Log is where everything is written. Required.
	Log *slog.Logger
	// Ready, when set, is called once the port is open and requests will be
	// answered, with the address it listens on. The desktop app opens its
	// window on it.
	Ready func(addr string)
	// OpenURL, when set, opens an address in the user's own browser. The
	// desktop app sets it: its window has no wallet, and a link to another
	// site belongs in the browser.
	OpenURL func(url string) error
}

// Run assembles the terminal and serves it until ctx is cancelled, then shuts
// down and returns nil. It returns an error, rather than exiting, when the
// terminal cannot start: a bind off this machine, an account with something
// missing, the port already taken.
func Run(ctx context.Context, cfg Config) error {
	log := cfg.Log
	if err := validateBind(cfg.Bind, cfg.Auth); err != nil {
		return err
	}

	// The port first, before any feed is dialled or the database opened, so a
	// second terminal on a taken port is refused at once and touches nothing.
	// Connections that arrive before Serve wait in the backlog.
	ln, err := net.Listen("tcp", cfg.Bind)
	if err != nil {
		return fmt.Errorf("listen on %s: %w", cfg.Bind, err)
	}
	defer ln.Close()

	// Feeds are created on demand, one per symbol a tab asks for, and closed
	// once nothing has wanted them for a while. Nothing is fed at startup:
	// which symbols matter is the browser's decision, not a launch flag's.
	// Every venue this terminal can read. Market data is public, so one set of
	// adapters is shared by every feed and every user; the private half lives
	// in internal/account, keyed by user id, and the two never mix.
	//
	// Propr is among them on a daemon with an account, and it has to be
	// switched on before the list is built.
	if cfg.Auth == AuthLocal {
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
	srv.SetVersion(cfg.Version)
	srv.SetOpenURL(cfg.OpenURL)

	// The account, when asked for. Must be attached before Handler is built:
	// the route table and the origin checks depend on whether this terminal
	// has one.
	if cfg.Auth == AuthLocal {
		prices := make(map[domain.Venue]armed.Prices, len(boards))
		for v, b := range boards {
			prices[v] = b
		}
		a, closeStore, err := setupAuth(ctx, cfg.Bind, cfg.Origins, cfg.Sandbox, cfg.ReconcileEvery, prices, log)
		if err != nil {
			return err
		}
		defer closeStore()
		srv.SetAuth(a)
		srv.EnablePropr()
	}

	httpSrv := &http.Server{
		Handler:           srv.Handler(cfg.Page),
		ReadHeaderTimeout: 10 * time.Second,
	}

	// Shutdown is waited for before Run returns, so the store closes after the
	// last request has finished rather than under it.
	shut := make(chan struct{})
	go func() {
		defer close(shut)
		<-ctx.Done()
		shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = httpSrv.Shutdown(shutCtx)
	}()

	// No mode to report any more. Every order this daemon accepts goes to an
	// exchange; what decides whether one is accepted is the per-account lock,
	// which is off until its owner turns it off.
	log.Info("terminal listening", "bind", cfg.Bind, "auth", cfg.Auth)
	if cfg.Page == nil {
		log.Info("no built page to serve; run the Vite dev server for the UI")
	}
	if cfg.Ready != nil {
		cfg.Ready(ln.Addr().String())
	}

	if err := httpSrv.Serve(ln); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return fmt.Errorf("http server: %w", err)
	}
	<-shut
	return nil
}

// validateBind keeps the terminal on this machine.
//
// There is no sign-in in front of the order routes: whoever can reach the
// port is the owner. So the daemon listens on loopback only, in either mode,
// and an unknown mode is refused rather than read as one of the two, so a
// typo cannot slip past the check.
func validateBind(bind, auth string) error {
	switch auth {
	case AuthNone, AuthLocal:
	default:
		return fmt.Errorf("unknown --auth %q; use %q or %q", auth, AuthLocal, AuthNone)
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
