package server

import (
	"bytes"
	"context"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/coingecko"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	"github.com/efebzkurt/awansi/internal/iconstore"
	"github.com/gin-gonic/gin"
)

// The watchlist: what a coin is called, what it costs, and how far it has moved
// today. Three endpoints, and the whole file is about not asking twice.
//
// /api/tickers        the venue's rolling 24h summary for every symbol
// /api/watchlist/seed the top twenty by market cap, as venue symbols
// /api/coin-icon/BTC  one logo, fetched once ever and then served off disk
//                     (?dex=xyz: a builder market's, Hyperliquid's own picture)
//
// None of it is on the price path. A tab that never opens the watchlist makes
// none of these calls, and every one of them failing leaves the chart, the book
// and the ticket exactly as they were.

// tickerTTL is how stale a 24h figure is allowed to get.
//
// The number itself moves slowly, it is a percentage over a whole day, and a
// trade moves it in the fourth decimal. What the browser is really watching is
// the last price beside it, and five seconds is under the interval anyone reads
// a watchlist at. Every tab shares this one cache, so the venue sees one call
// per five seconds no matter how many rows or windows are open.
const tickerTTL = 5 * time.Second

// coinTTL is how long the market-cap ranking is held.
//
// Rankings move over weeks. This is long because the free tier is rate limited
// per minute and because the ranking only decides what an empty watchlist opens
// with, once the user has edited theirs, this is only the logo map.
const coinTTL = 6 * time.Hour

// seedSize is how many rows a first run gets, seedLead included.
const seedSize = 20

// pegged are the assets skipped when seeding.
//
// They rank high by market cap and chart as a flat line at 1.00: a watchlist
// that opens with USDC and DAI in it has spent two of its twenty rows saying
// that a dollar is worth a dollar. Anyone who wants one can still add it.
var pegged = map[string]bool{
	"USDT": true, "USDC": true, "DAI": true, "FDUSD": true, "TUSD": true,
	"USDE": true, "BUSD": true, "PYUSD": true, "USDS": true,
}

// fallbackSeed is the watchlist a first run gets when CoinGecko cannot be
// reached.
//
// Written down rather than left empty, because the alternative is a new user
// opening the panel to nothing and no way to tell a broken feature from an
// empty list. It will drift out of date; that is the cost of it working with
// the network off, and the live ranking above replaces it whenever it answers.
var fallbackSeed = []string{
	"BTC", "ETH", "XRP", "BNB", "SOL", "DOGE", "TRX", "ADA", "LINK", "AVAX",
	"XLM", "SUI", "HBAR", "BCH", "TON", "LTC", "DOT", "UNI", "NEAR", "AAVE",
}

// seedLead is the head of every new watchlist, in this order: bitcoin, the
// broad US index, gold, and Hyperliquid's own token. A coin is named by its
// asset and a builder market by its symbol, since a builder market is never
// matched against the coin ranking (see coinContracts). Each only where it is
// listed; the rows after them are the top coins by market cap, up to
// seedSize in all.
var seedLead = []string{"BTC", "XYZ:SP500USDC", "XYZ:GOLDUSDC", "HYPE"}

// safeBase is what an asset name is allowed to be before it reaches the file
// system. Upper-case letters and digits only.
//
// This is the one input in this file that becomes a path. Bases are
// [A-Z0-9] once upper cased, BTC, KPEPE, ETHW, so nothing legitimate is turned
// away, and "../../etc" never gets as far as filepath.Join.
var safeBase = regexp.MustCompile(`^[A-Z0-9]{1,20}$`)

// tickers returns one venue's 24h summary, cached.
//
// Five-second-old numbers beat an error banner, so a failed fetch is answered
// with whatever is held. A watchlist that blanks out on one failed poll is
// worse than one that is briefly behind. See ttlcache.Cache.Get.
func (s *Server) tickers(ctx context.Context, v domain.Venue) ([]domain.Ticker, error) {
	return s.tick.Get(v, func() ([]domain.Ticker, error) {
		market, err := s.reg.Market(v)
		if err != nil {
			return nil, err
		}
		return market.Tickers(ctx)
	})
}

// deriveOpens records the price each symbol's 24-hour window opened at.
//
// Called by the ticker cache whenever a list lands, rather than computed on
// demand: the live watchlist reads twenty of these four times a second off a
// list of five hundred, and rebuilding it each time is work with nothing to
// show for it.
//
// The venue reports the last price and the move; the price the window opened at
// is the difference. Derived rather than asked for, because the endpoint does
// not return it and these two agree with each other by construction.
func (s *Server) deriveOpens(v domain.Venue, list []domain.Ticker) {
	opens := make(map[domain.Symbol]float64, len(list))
	for _, t := range list {
		if o := t.Last - t.Change; o > 0 {
			opens[t.Symbol] = o
		}
	}
	s.opensMu.Lock()
	s.opens[v] = opens
	s.opensMu.Unlock()
}

// tickerOpens is the 24h open per symbol, without waiting for anything.
//
// The live watchlist is built four times a second on the session's own loop,
// and that loop also writes to the socket. A REST call on it would stall every
// chart in the tab for the length of a round trip, so this returns what is held
// and starts a refresh in the background when it has gone stale. The numbers it
// hands back are at worst one TTL old, and what they are used for, the price
// a rolling 24-hour window opened at, moves slowly enough that this is not a
// compromise.
func (s *Server) tickerOpens(v domain.Venue) map[domain.Symbol]float64 {
	if _, fresh := s.tick.Peek(v); !fresh {
		s.tick.Refresh(v, func() ([]domain.Ticker, error) {
			ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
			defer cancel()
			market, err := s.reg.Market(v)
			if err != nil {
				return nil, err
			}
			return market.Tickers(ctx)
		})
	}
	s.opensMu.Lock()
	defer s.opensMu.Unlock()
	return s.opens[v]
}

// coins returns the market-cap ranking, cached, best rank first.
func (s *Server) coins(ctx context.Context) ([]coingecko.Coin, error) {
	return s.coin.Get(struct{}{}, func() ([]coingecko.Coin, error) {
		return s.cg.Markets(ctx, 250)
	})
}

// coinBySymbol indexes the ranking by asset, highest market cap wins.
//
// Tickers collide, several coins call themselves BTC and more than one calls
// itself SOL. The list arrives ordered by market cap, so keeping the first
// occurrence of each resolves every collision the same way a human would.
func coinBySymbol(list []coingecko.Coin) map[string]coingecko.Coin {
	out := make(map[string]coingecko.Coin, len(list))
	for _, c := range list {
		k := strings.ToUpper(c.Symbol)
		if _, seen := out[k]; !seen {
			out[k] = c
		}
	}
	return out
}

// assetOf reduces a venue base to the asset it represents.
//
// A venue may quote the cheap coins in multiples so the tick size stays usable:
// the contract is 1000PEPE, and the thing it tracks is PEPE. Left alone,
// every one of those misses the ranking and loses its logo.
func assetOf(base string) string {
	for _, mult := range []string{"1000000", "1000"} {
		if strings.HasPrefix(base, mult) && len(base) > len(mult) {
			return base[len(mult):]
		}
	}
	return base
}

// handleTickers serves the 24h summary for every symbol.
func (s *Server) handleTickers(c *gin.Context) {
	w, r := c.Writer, c.Request
	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()

	list, err := s.tickers(ctx, v)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"tickers": list, "venue": v})
}

// preferContract says whether want should replace held as the contract that
// represents one asset.
//
// Turnover first, then USDT, then the shorter name, then spelling. Everything
// after turnover only decides ties, which in practice means the run where the
// ticker fetch failed: without them the answer would come from map iteration
// order and change between two page loads.
//
// USDT ahead of the rest as the tie-break rather than as the rule, because a
// venue where USDC were the deeper book would want the USDC contract and
// turnover says so. This is only what to do when nothing is known.
func preferContract(want, held domain.Instrument, vol map[domain.Symbol]float64) bool {
	if a, b := vol[want.Symbol], vol[held.Symbol]; a != b {
		return a > b
	}
	if w, h := want.Quote == settleQuote, held.Quote == settleQuote; w != h {
		return w
	}
	if len(want.Symbol) != len(held.Symbol) {
		return len(want.Symbol) < len(held.Symbol)
	}
	return want.Symbol < held.Symbol
}

// settleQuote is the quote asset a tie falls back to, which is the one every
// venue here lists and the one with the deeper book on almost every market.
const settleQuote = "USDT"

// SeedRow is one line of a first-run watchlist.
type SeedRow struct {
	Symbol string `json:"symbol"`
	Base   string `json:"base"`
	Name   string `json:"name"`
	Rank   int    `json:"rank"`
}

// handleSeed serves the watchlist a browser with nothing saved should open
// with: seedLead, then the top coins by market cap that this venue actually
// lists, seedSize rows in all. See seedRows.
//
// Intersected with the instrument list rather than served raw, because a
// ranking is not a set of contracts. Several of the top twenty by market cap
// have no perpetual here at all, and a watchlist row that cannot become a chart
// is a dead row.
//
// Where an asset has more than one contract, see preferContract for which of
// them the row gets.
func (s *Server) handleSeed(c *gin.Context) {
	w, r := c.Writer, c.Request
	v, err := s.venueOf(r)
	if err != nil {
		writeErr(w, http.StatusBadRequest, err.Error())
		return
	}
	ctx, cancel := timeoutCtx(r, 30*time.Second)
	defer cancel()

	inst, err := s.instruments(ctx, v)
	if err != nil {
		writeErr(w, http.StatusBadGateway, err.Error())
		return
	}
	// Turnover per symbol, so the pick below is by liquidity. Best effort: a
	// failed fetch leaves the map empty and the tie-break decides instead.
	vol := make(map[domain.Symbol]float64)
	if list, err := s.tickers(ctx, v); err == nil {
		for _, t := range list {
			vol[t.Symbol] = t.QuoteVolume
		}
	} else {
		s.log.Warn("watchlist seed picking contracts without turnover", "err", err)
	}

	// Asset -> the contract that trades it, so 1000PEPE is reachable as PEPE
	// and BTC lands on the deep contract rather than the thin one.
	//
	// By turnover, which is a rule that stays true. The seed's job is to name
	// the contract that trades an asset, and the one that trades it is the
	// liquid one. This used to be first wins, on the argument that exchangeInfo
	// arrives sorted by symbol and the plain contract sorts before the
	// multiplied one. That argument died the day USDC perpetuals joined the
	// list: BTCUSDC sorts ahead of BTCUSDT, so every first run would quietly
	// have seeded the thinner contract. Turnover answers the multiplied case
	// too, so one rule replaces two and neither is about spelling.
	//
	// The comparison crosses quote assets, which is fair only because every
	// quote asset on USD-M is a dollar stablecoin. See domain.Ticker.QuoteVolume.
	symbolFor := coinContracts(inst, vol)

	ranked, cgErr := s.coins(ctx)
	if cgErr != nil {
		s.log.Warn("watchlist seed falling back", "err", cgErr)
		ranked = fallbackCoins()
	}
	writeJSON(w, http.StatusOK, map[string]any{"symbols": seedRows(inst, symbolFor, ranked)})
}

// seedRows is a first run's watchlist: seedLead in its order, then the coins
// of the ranking in theirs, skipping any already in, until there are
// seedSize. Pegged coins are left out, and so is anything this venue does not
// list, so a short venue gives a short list rather than dead rows.
func seedRows(inst []domain.Instrument, symbolFor map[string]string, ranked []coingecko.Coin) []SeedRow {
	listed := make(map[string]domain.Instrument, len(inst))
	for _, in := range inst {
		listed[string(in.Symbol)] = in
	}
	byAsset := coinBySymbol(ranked)

	out := make([]SeedRow, 0, seedSize)
	in := make(map[string]bool, seedSize)
	put := func(r SeedRow) {
		if len(out) < seedSize && !in[r.Symbol] {
			in[r.Symbol] = true
			out = append(out, r)
		}
	}
	coin := func(asset string) (SeedRow, bool) {
		asset = strings.ToUpper(asset)
		sym, ok := symbolFor[asset]
		if !ok || pegged[asset] {
			return SeedRow{}, false
		}
		c := byAsset[asset]
		name := c.Name
		if name == "" {
			name = asset
		}
		return SeedRow{Symbol: sym, Base: asset, Name: name, Rank: c.Rank}, true
	}

	for _, lead := range seedLead {
		if strings.Contains(lead, ":") {
			if b, ok := listed[lead]; ok {
				name := b.Name
				if name == "" {
					name = b.Base
				}
				put(SeedRow{Symbol: lead, Base: b.Base, Name: name})
			}
		} else if r, ok := coin(lead); ok {
			put(r)
		}
	}
	for _, c := range ranked {
		if r, ok := coin(c.Symbol); ok {
			put(r)
		}
	}
	return out
}

// fallbackCoins is fallbackSeed as a ranking, for when CoinGecko is out of
// reach: its order is the rank, and each name is the asset.
func fallbackCoins() []coingecko.Coin {
	out := make([]coingecko.Coin, len(fallbackSeed))
	for i, a := range fallbackSeed {
		out[i] = coingecko.Coin{Symbol: strings.ToLower(a), Rank: i + 1}
	}
	return out
}

// coinContracts is each coin's contract by asset, the deep one where a coin
// has several, see preferContract.
//
// A builder exchange's market is never a coin, whatever its ticker: matched
// against the ranking, CoinGecko's GOLD token would seed xyz's gold. Those
// are added by name, see seedLead.
func coinContracts(inst []domain.Instrument, vol map[domain.Symbol]float64) map[string]string {
	symbolFor := make(map[string]string, len(inst))
	best := make(map[string]domain.Instrument, len(inst))
	for _, in := range inst {
		if in.Dex != "" {
			continue
		}
		a := strings.ToUpper(assetOf(in.Base))
		held, seen := best[a]
		if !seen || preferContract(in, held, vol) {
			best[a], symbolFor[a] = in, string(in.Symbol)
		}
	}
	return symbolFor
}

// handleIcon serves one coin logo, fetching it once and keeping it.
//
// The browser only ever talks to this daemon. That is the whole point of the
// cache: the alternative is an <img> per row pointed at a third-party host,
// which would make the page's privacy and offline behaviour depend on someone
// else's CDN. Here the first request for a coin costs one upstream fetch and
// every request after it is a file read.
func (s *Server) handleIcon(c *gin.Context) {
	w, r := c.Writer, c.Request
	base := strings.ToUpper(c.Param("base"))
	if !safeBase.MatchString(base) {
		http.Error(w, "bad asset", http.StatusBadRequest)
		return
	}
	// A builder market is a share, a metal or a currency, never a coin, so it
	// never reaches CoinGecko: its logo for "GOLD" or "TSLA" is some token's.
	// Hyperliquid's own picture, or a 404 and the lettermark.
	if dex := c.Query("dex"); dex != "" {
		s.serveDexIcon(w, r, strings.ToLower(dex), base)
		return
	}
	asset := assetOf(base)

	if path, ok := s.icons.Lookup(asset); ok {
		serveIconFile(w, r, path)
		return
	}

	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()

	ranked, err := s.coins(ctx)
	if err != nil {
		// No ranking means no image URL. 404 rather than 502: the browser's
		// answer is the same either way, draw the lettermark, and a row
		// that quietly falls back is better than one that logs an error.
		http.NotFound(w, r)
		return
	}
	coin, ok := coinBySymbol(ranked)[asset]
	if !ok || coin.Image == "" {
		http.NotFound(w, r)
		return
	}

	body, ct, err := s.cg.Icon(ctx, coin.Image)
	if err != nil {
		s.log.Debug("icon fetch failed", "asset", asset, "err", err)
		http.NotFound(w, r)
		return
	}
	path, err := s.icons.Put(asset, ct, body)
	if err != nil {
		// It was fetched; failing to keep it is not a reason to withhold it.
		// The next request pays for another fetch, which is the old behaviour.
		s.log.Warn("icon cache write failed", "asset", asset, "err", err)
		w.Header().Set("Content-Type", ct)
		w.Header().Set("Cache-Control", "public, max-age=86400")
		_, _ = w.Write(body)
		return
	}
	serveIconFile(w, r, path)
}

// serveDexIcon serves Hyperliquid's picture for one builder market: from
// disk once fetched, otherwise from the app, then kept. No picture, or the app
// not answering, is a 404 and the lettermark.
func (s *Server) serveDexIcon(w http.ResponseWriter, r *http.Request, dex, base string) {
	coin, ok := hyperliquid.IconCoin(dex, base)
	if !ok {
		http.NotFound(w, r)
		return
	}
	// Its own folder, so xyz's TSLA and a coin called TSLA never share a file.
	dir := iconstore.Dir(filepath.Join(string(s.icons), "hyperliquid-"+dex))
	// Drawn as an <img>, where an SVG runs nothing, but opened on its own it
	// would be a document on this origin. It is given nothing to run with.
	w.Header().Set("Content-Security-Policy", "default-src 'none'; img-src data:; style-src 'unsafe-inline'")

	if path, ok := dir.Lookup(coin); ok {
		serveIconFile(w, r, path)
		return
	}
	ctx, cancel := timeoutCtx(r, 20*time.Second)
	defer cancel()
	body, err := s.hlIcons.Fetch(ctx, dex, coin)
	if err != nil {
		if !errors.Is(err, hyperliquid.ErrNoIcon) {
			s.log.Debug("hyperliquid icon fetch failed", "dex", dex, "coin", coin, "err", err)
		}
		http.NotFound(w, r)
		return
	}
	path, err := dir.Put(coin, "image/svg+xml", body)
	if err != nil {
		// Fetched; failing to keep it is not a reason to withhold it.
		s.log.Warn("icon cache write failed", "dex", dex, "coin", coin, "err", err)
		w.Header().Set("Content-Type", "image/svg+xml")
		w.Header().Set("Cache-Control", "public, max-age=86400")
		http.ServeContent(w, r, coin+".svg", time.Time{}, bytes.NewReader(body))
		return
	}
	serveIconFile(w, r, path)
}

func serveIconFile(w http.ResponseWriter, r *http.Request, path string) {
	f, err := os.Open(path)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		http.NotFound(w, r)
		return
	}
	// A coin's logo changes about never, so it is worth telling the browser to
	// stop asking. ServeContent handles the conditional request and the range
	// header, neither of which is worth writing again here.
	w.Header().Set("Cache-Control", "public, max-age=86400")
	http.ServeContent(w, r, filepath.Base(path), st.ModTime(), f)
}
