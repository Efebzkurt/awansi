package daemon

import (
	"context"
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/armed"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/secrets"
	"github.com/efebzkurt/awansi/internal/server"
	"github.com/efebzkurt/awansi/internal/store"
)

// Environment the local mode reads, from .env.local through deploy/dev.sh.
//
// Prefixed, so nothing here collides with other variables on the machine.
const (
	envDatabaseURL = "AWANSI_DATABASE_URL"
	// envAgentName is what this terminal's API wallets are called on the
	// Hyperliquid account. Empty is "Awansi". Hyperliquid keeps one per name,
	// so two terminals trading one account need a name each, or connecting
	// either revokes the other's key.
	envAgentName = "AWANSI_HL_AGENT_NAME"
)

// devFrontendPort is where `npm --prefix frontend run dev` serves the page,
// which proxies /api and /ws to this daemon.
const devFrontendPort = "5175"

// setupAuth builds everything the local mode needs, or explains what is
// missing and refuses.
//
// Every requirement is reported at once rather than one per restart.
func setupAuth(ctx context.Context, bind, extraOrigins string, sandbox bool,
	sweepEvery time.Duration, prices map[domain.Venue]armed.Prices, log *slog.Logger) (*server.Auth, func(), error) {
	var missing []string

	dsn := strings.TrimSpace(os.Getenv(envDatabaseURL))
	if dsn == "" {
		missing = append(missing, envDatabaseURL)
	}
	if strings.TrimSpace(os.Getenv(secrets.EnvPrefix)) == "" {
		missing = append(missing, secrets.EnvPrefix)
	}
	if len(missing) > 0 {
		return nil, nil, fmt.Errorf("--auth=local needs %s;\n"+
			"  %s   the local database, written by ./deploy/setup.sh\n"+
			"  %s        base64 of 32 random bytes, written by ./deploy/setup.sh",
			strings.Join(missing, ", "), envDatabaseURL, secrets.EnvPrefix)
	}

	origins, err := localOrigins(bind, extraOrigins)
	if err != nil {
		return nil, nil, err
	}

	keyring, err := secrets.FromEnv()
	if err != nil {
		return nil, nil, err
	}

	hyperliquid.SetAgentName(os.Getenv(envAgentName))
	log.Info("hyperliquid API wallets named", "name", hyperliquid.AgentName())

	st, err := store.Open(ctx, dsn)
	if err != nil {
		return nil, nil, err
	}
	closeStore := func() { _ = st.Close() }

	// Migrations run at startup rather than as a separate step, so a database
	// is always the shape the binary expects.
	migCtx, cancel := context.WithTimeout(ctx, 60*time.Second)
	defer cancel()
	if err := store.Migrate(migCtx, st.DB); err != nil {
		closeStore()
		return nil, nil, err
	}
	log.Info("database ready", "migrations", "applied")

	// The private connections, one per venue, started on demand when a tab
	// needs one and closed once nothing has wanted it for a while.
	hub := account.NewHub(ctx, st, keyring, sandbox, log)

	// Keeps the ledger current while no tab is open. A stop that fires
	// overnight is recorded when it happens rather than when the terminal is
	// next opened, see account.Sweep.
	go hub.Sweep(ctx, sweepEvery)
	go logUsage(ctx, log, hub)

	// The entries resting with a bracket planned, watched against the trades
	// the watchlist already streams, so one that fills with no tab open gets
	// its target and stop within seconds. See package armed.
	go armed.New(st, hub, prices, log).Run(ctx)

	if sandbox {
		log.Warn("SANDBOX: signed requests go to each venue's testnet, not the real exchange")
	}

	a, err := server.NewAuth(st, keyring, hub, origins, sandbox)
	if err != nil {
		closeStore()
		return nil, nil, err
	}
	log.Info("local account ready", "origins", strings.Join(origins, " "))
	return a, closeStore, nil
}

// localOrigins is the pages allowed to call the write routes and open the
// websocket: this daemon's own address, for a built frontend it serves, and
// the Vite dev server's, both by name and by address, plus any extra given
// with --origin.
//
// Exact origins rather than a pattern. With no sign-in, this list is what
// keeps a page on another site from trading.
func localOrigins(bind, extra string) ([]string, error) {
	_, port, err := net.SplitHostPort(bind)
	if err != nil {
		return nil, fmt.Errorf("bad --bind %q: %w", bind, err)
	}
	out := []string{
		"http://localhost:" + port, "http://127.0.0.1:" + port,
		"http://localhost:" + devFrontendPort, "http://127.0.0.1:" + devFrontendPort,
	}
	more, err := parseOrigins(extra)
	if err != nil {
		return nil, err
	}
	return append(out, more...), nil
}

// parseOrigins validates extra origins given with --origin.
//
// An origin is scheme://host[:port] and nothing else, no path, no trailing
// slash, because that is the form a browser puts in the Origin header and the
// form the checks compare against. Accepting a sloppier value would produce a
// check that silently never matches. Only loopback hosts: the daemon answers
// nothing else (see server.withLocalHost), so any other origin is a mistake.
func parseOrigins(raw string) ([]string, error) {
	var out []string
	for _, part := range strings.Split(raw, ",") {
		part = strings.TrimSpace(strings.TrimRight(strings.TrimSpace(part), "/"))
		if part == "" {
			continue
		}
		u, err := url.Parse(part)
		if err != nil || u.Host == "" {
			return nil, fmt.Errorf("--origin %q is not a URL", part)
		}
		if u.Path != "" && u.Path != "/" {
			return nil, fmt.Errorf("--origin %q must be scheme://host, with no path", part)
		}
		if u.Scheme != "http" && u.Scheme != "https" {
			return nil, fmt.Errorf("--origin %q must be http or https", part)
		}
		if !isLoopback(u.Hostname()) {
			return nil, fmt.Errorf("--origin %q is not on this machine; the terminal only answers on localhost", part)
		}
		out = append(out, u.Scheme+"://"+u.Host)
	}
	return out, nil
}

// isLoopback is whether a host names this machine: localhost or a loopback
// address.
func isLoopback(host string) bool {
	if strings.EqualFold(host, "localhost") {
		return true
	}
	ip := net.ParseIP(strings.TrimSuffix(strings.TrimPrefix(host, "["), "]"))
	return ip != nil && ip.IsLoopback()
}
