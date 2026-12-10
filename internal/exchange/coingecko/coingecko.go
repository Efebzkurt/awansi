// Package coingecko covers the two things the venue does not publish: what a coin
// is worth in total, and what its logo looks like.
//
// Neither is market data. The ranking decides what a first-run watchlist opens
// with and the logos are decoration, so both are read once and cached hard,
// nothing here is on the path of a price update, and a failure here must leave
// the terminal working exactly as it did before.
//
// One upstream call serves both. /coins/markets returns the top N by market cap
// with an image URL on each row, so the ranking and the icon map are the same
// response rather than two dependencies on the same host.
package coingecko

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// APIBase is the free public endpoint. No key, and rate limited per minute,
// which is why callers are expected to cache what they get.
const APIBase = "https://api.coingecko.com/api/v3"

// maxIconBytes bounds what an icon fetch will read.
//
// The URLs come back from a third party and are handed to an http.Get. These
// are 5-15KB PNGs; anything claiming to be much larger is not a coin logo, and
// reading it into memory to find that out is the mistake this avoids.
const maxIconBytes = 512 << 10

// Client reads the public API. It holds no key and can only read.
type Client struct {
	BaseURL string
	HTTP    *http.Client
}

func New() *Client {
	return &Client{
		BaseURL: APIBase,
		// Long: this is a free tier that queues
		// under load, and nothing waiting on it is time-critical.
		HTTP: &http.Client{Timeout: 30 * time.Second},
	}
}

// Coin is one row of the market-cap ranking.
type Coin struct {
	// Symbol is the bare asset, lower case as the API returns it, "btc", not
	// "BTCUSDT". Mapping that onto a venue's contract name is the caller's job.
	Symbol string `json:"symbol"`
	Name   string `json:"name"`
	Rank   int    `json:"rank"`
	// Image is an absolute URL on CoinGecko's own image host.
	Image string `json:"image"`
}

// Markets returns the top n coins by market capitalisation, best first.
//
// n is capped at 250, which is the API's own per-page maximum and far past the
// point of usefulness: a coin outside the top 250 by market cap that also has a
// USDT perpetual is rare enough to be worth a lettermark instead of a logo.
func (c *Client) Markets(ctx context.Context, n int) ([]Coin, error) {
	if n <= 0 {
		n = 250
	}
	if n > 250 {
		n = 250
	}
	q := url.Values{}
	q.Set("vs_currency", "usd")
	q.Set("order", "market_cap_desc")
	q.Set("per_page", strconv.Itoa(n))
	q.Set("page", "1")
	// The sparkline is a 168-point array per coin and nothing here draws it.
	q.Set("sparkline", "false")

	var rows []struct {
		Symbol string `json:"symbol"`
		Name   string `json:"name"`
		Image  string `json:"image"`
		Rank   int    `json:"market_cap_rank"`
	}
	if err := c.get(ctx, "/coins/markets", q, &rows); err != nil {
		return nil, err
	}

	out := make([]Coin, 0, len(rows))
	for i, r := range rows {
		if r.Symbol == "" {
			continue
		}
		rank := r.Rank
		// A coin with no rank of its own keeps its position in the response,
		// which was ordered by market cap: the ordinal is the useful part and
		// a zero would sort it to the front.
		if rank == 0 {
			rank = i + 1
		}
		out = append(out, Coin{
			Symbol: strings.ToLower(r.Symbol),
			Name:   r.Name,
			Rank:   rank,
			Image:  r.Image,
		})
	}
	return out, nil
}

// Icon fetches one logo. It returns the bytes and the content type the host
// served them as.
//
// The URL is not taken on trust just because it arrived from the API: it has to
// be an https URL on a CoinGecko host, and the response has to claim to be an
// image. Everything here ends up on disk in a cache directory and then in an
// <img> tag, and neither is a good place to discover that a redirect went
// somewhere else.
func (c *Client) Icon(ctx context.Context, raw string) (body []byte, contentType string, err error) {
	u, err := url.Parse(raw)
	if err != nil {
		return nil, "", fmt.Errorf("icon url: %w", err)
	}
	if u.Scheme != "https" || !isCoinGeckoHost(u.Host) {
		return nil, "", fmt.Errorf("icon url is not on coingecko: %s", raw)
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.String(), nil)
	if err != nil {
		return nil, "", err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return nil, "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, "", fmt.Errorf("icon: %s", resp.Status)
	}
	ct := resp.Header.Get("Content-Type")
	if !strings.HasPrefix(ct, "image/") {
		return nil, "", fmt.Errorf("icon: not an image (%s)", ct)
	}

	b, err := io.ReadAll(io.LimitReader(resp.Body, maxIconBytes+1))
	if err != nil {
		return nil, "", err
	}
	if len(b) > maxIconBytes {
		return nil, "", fmt.Errorf("icon: larger than %d bytes", maxIconBytes)
	}
	return b, ct, nil
}

// isCoinGeckoHost reports whether h is CoinGecko's own image or API host.
//
// Matched on the registrable domain with a leading dot, so "coingecko.com" and
// "coin-images.coingecko.com" pass and "coingecko.com.example.net" does not,
// which a plain strings.Contains would have waved through.
func isCoinGeckoHost(h string) bool {
	h = strings.ToLower(h)
	if i := strings.IndexByte(h, ':'); i >= 0 {
		h = h[:i]
	}
	for _, d := range []string{"coingecko.com", "coingecko.io"} {
		if h == d || strings.HasSuffix(h, "."+d) {
			return true
		}
	}
	return false
}

func (c *Client) get(ctx context.Context, path string, q url.Values, out any) error {
	u := c.BaseURL + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	resp, err := c.HTTP.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return err
	}
	if resp.StatusCode != http.StatusOK {
		// 429 is the one worth naming. The free tier's limit is per minute and
		// the fix is to wait, not to retry harder, a caller that cannot tell
		// this apart from a 500 will hammer it.
		if resp.StatusCode == http.StatusTooManyRequests {
			return fmt.Errorf("coingecko: rate limited")
		}
		return fmt.Errorf("coingecko %s: %s: %s", path, resp.Status, truncate(body))
	}
	return json.Unmarshal(body, out)
}

func truncate(b []byte) string {
	const max = 200
	if len(b) > max {
		return string(b[:max]) + "..."
	}
	return string(b)
}
