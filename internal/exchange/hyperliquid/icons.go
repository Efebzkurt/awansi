package hyperliquid

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Icons fetches Hyperliquid's own logo for a builder market, from the app.
//
// CoinGecko cannot draw these. It knows coins, and its logo for "GOLD" or
// "TSLA" is some token's. Hyperliquid's app draws every market it lists, a
// company's logo, a flag for a currency or a country's index, a bar for a
// metal, and serves each at
//
//	https://app.hyperliquid.xyz/coins/xyz:TSLA.svg
//
// The pictures belong to the companies and to Hyperliquid, so the repository
// carries none of them: each terminal asks the app for the ones it draws, the
// way a browser on Hyperliquid's own site would, and the daemon keeps them on
// disk (see serveDexIcon). That path is the app's own and not an API anybody
// promised, so anything it answers that is not an inert SVG is no picture,
// and the market is drawn as its lettermark.
type Icons struct {
	// Base is the app's origin, swapped for a test server in tests.
	Base string
	HTTP *http.Client

	// misses are markets the app had no picture for, and when to ask again.
	// Without them a watchlist of markets with no picture asks for every one
	// of them on every render.
	mu     sync.Mutex
	misses map[string]time.Time
	now    func() time.Time
}

// AppBase is where Hyperliquid's app serves its market pictures.
const AppBase = "https://app.hyperliquid.xyz"

const (
	// The largest kept picture today is a little under 400 KB.
	maxIconBytes = 1 << 20
	// A market with no picture gains one when the app adds it, which is rare.
	missTTL = 6 * time.Hour
	// A failed request is not an answer, but it is not retried per render
	// either: offline, every row would otherwise wait on its own timeout.
	failTTL = time.Minute
)

// ErrNoIcon is the app having no picture for the market, or one that is not
// safe to serve.
var ErrNoIcon = errors.New("hyperliquid: no icon for this market")

func NewIcons() *Icons {
	return &Icons{Base: AppBase, HTTP: &http.Client{Timeout: 15 * time.Second}}
}

// IconCoin is the coin as a picture is named, upper case and without the dex
// prefix, and whether dex and coin name a market that can have one. Only xyz
// has pictures, and the coin goes into a URL and a file name, so it is held to
// letters and digits.
func IconCoin(dex, coin string) (string, bool) {
	if dex != XYZ {
		return "", false
	}
	coin = strings.ToUpper(strings.TrimPrefix(strings.ToLower(coin), dex+":"))
	if !iconCoin.MatchString(coin) {
		return "", false
	}
	return coin, true
}

var iconCoin = regexp.MustCompile(`^[A-Z0-9]{1,20}$`)

// Fetch asks the app for the picture of one market. ErrNoIcon when there is
// none; any other error is the request failing.
func (c *Icons) Fetch(ctx context.Context, dex, coin string) ([]byte, error) {
	coin, ok := IconCoin(dex, coin)
	if !ok {
		return nil, ErrNoIcon
	}
	key := dex + ":" + coin
	if c.missed(key) {
		return nil, ErrNoIcon
	}
	b, err := c.fetch(ctx, key)
	switch {
	case errors.Is(err, ErrNoIcon):
		c.miss(key, missTTL)
	case err != nil:
		c.miss(key, failTTL)
	}
	return b, err
}

func (c *Icons) fetch(ctx context.Context, key string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.Base+"/coins/"+key+".svg", nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	switch {
	case resp.StatusCode == http.StatusNotFound:
		return nil, ErrNoIcon
	case resp.StatusCode != http.StatusOK:
		return nil, fmt.Errorf("hyperliquid icon %s: %s", key, resp.Status)
	}
	// A market the app has no picture for is answered with the app's own HTML
	// page and a 200, not a 404.
	if ct := resp.Header.Get("Content-Type"); !strings.HasPrefix(strings.ToLower(ct), "image/svg+xml") {
		return nil, ErrNoIcon
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, maxIconBytes+1))
	if err != nil {
		return nil, err
	}
	if len(b) > maxIconBytes || !InertSVG(b) {
		return nil, ErrNoIcon
	}
	return b, nil
}

// InertSVG is whether b is an SVG that draws without running or loading
// anything. The pictures are served from the daemon's own origin, where a
// script inside one would run as the terminal.
func InertSVG(b []byte) bool {
	if !strings.Contains(string(b[:min(len(b), 400)]), "<svg") {
		return false
	}
	return !activeSVG.Match(b)
}

var activeSVG = regexp.MustCompile(`(?i)<script|<foreignObject|\son[a-z]+\s*=|javascript:|(?:href|src)\s*=\s*["']https?:`)

func (c *Icons) missed(key string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	until, ok := c.misses[key]
	return ok && c.clock().Before(until)
}

func (c *Icons) miss(key string, ttl time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.misses == nil {
		c.misses = map[string]time.Time{}
	}
	c.misses[key] = c.clock().Add(ttl)
}

func (c *Icons) clock() time.Time {
	if c.now != nil {
		return c.now()
	}
	return time.Now()
}
