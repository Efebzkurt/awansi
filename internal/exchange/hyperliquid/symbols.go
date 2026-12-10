package hyperliquid

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Settle is the one asset every Hyperliquid perpetual is margined and settled in.
const Settle = "USDC"

// SymbolOf is this project's name for a Hyperliquid coin: the coin upper cased
// with the settle asset after it, BTC to BTCUSDC, and xyz:TSLA to XYZ:TSLAUSDC.
// A builder exchange's coin keeps its prefix because the same ticker can list
// on two exchanges, and the two are different markets.
//
// Upper cased because the rest of the terminal compares symbols as upper case
// strings. Hyperliquid has a family of coins quoted per thousand, kPEPE and
// kBONK, whose lower case k is part of the name, so the way back from a symbol
// to a coin is a table lookup, see Market.coin, and never a lower casing.
func SymbolOf(coin string) domain.Symbol {
	return domain.Symbol(strings.ToUpper(coin) + Settle)
}

// TickFor is the price step for a market trading at px.
//
// Hyperliquid publishes no tick size. Its rule is that a price has at most five
// significant figures and at most 6 - szDecimals places, and that a whole
// number is always accepted whatever its length. So the tick moves with the
// price: BTC at 83,650 ticks in whole dollars, ETH at 1,900 in dimes, and a coin
// crossing a power of ten changes its tick by ten.
//
// The figure here is what the size control, the ladder and range bars work in.
// What decides the number actually sent is the venue's own rounding in the
// trading package, which applies the same rule to the exact price.
func TickFor(px float64, szDecimals int) float64 {
	floor := math.Pow10(-(6 - szDecimals))
	if px <= 0 || math.IsInf(px, 0) || math.IsNaN(px) {
		return floor
	}
	tick := math.Pow10(int(math.Floor(math.Log10(px))) - 4)
	if tick < floor {
		tick = floor
	}
	// Whole numbers always pass, so a price of six digits still ticks in ones
	// rather than in tens.
	if tick > 1 {
		tick = 1
	}
	return tick
}

// asset is one perpetual as meta lists it, with the context that came with it.
type asset struct {
	Name         string `json:"name"`
	SzDecimals   int    `json:"szDecimals"`
	MaxLeverage  int    `json:"maxLeverage"`
	MarginTable  int    `json:"marginTableId"`
	OnlyIsolated bool   `json:"onlyIsolated"`
	IsDelisted   bool   `json:"isDelisted"`
	// MarginMode is "strictIsolated" or "noCross" on the markets that refuse
	// cross margin, and absent everywhere else.
	MarginMode string `json:"marginMode"`
}

type marginTier struct {
	LowerBound  string `json:"lowerBound"`
	MaxLeverage int    `json:"maxLeverage"`
}

type meta struct {
	Universe []asset `json:"universe"`
	// marginTables arrives as [[id, {description, marginTiers}], ...].
	MarginTables [][2]jsonRaw `json:"marginTables"`
}

// assetCtx is one market's live figures, in the same order as meta's universe.
type assetCtx struct {
	Funding      string   `json:"funding"`
	OpenInterest string   `json:"openInterest"`
	PrevDayPx    string   `json:"prevDayPx"`
	DayNtlVlm    string   `json:"dayNtlVlm"`
	Premium      string   `json:"premium"`
	OraclePx     string   `json:"oraclePx"`
	MarkPx       string   `json:"markPx"`
	MidPx        string   `json:"midPx"`
	ImpactPxs    []string `json:"impactPxs"`
	DayBaseVlm   string   `json:"dayBaseVlm"`
}

// market is what this adapter keeps per symbol.
type market struct {
	coin string
	// dex is the builder exchange the coin lists on, "" for the main list.
	dex string
	// index is the asset number Hyperliquid uses on the wire for this coin,
	// offset for a builder exchange, see AssetID.
	index int
	// szDecimals is how many decimals a size may have, which also bounds the
	// price's: see PriceWire.
	szDecimals int
	inst       domain.Instrument
	tiers      []domain.LeverageTier
}

// universeTTL is how long a read of meta and the asset contexts is trusted.
//
// Short, because the tick is computed from the mark it came with. A minute is
// long enough that the twenty-weight request is a rounding error in the budget
// and short enough that a coin crossing a power of ten is not left ticking at
// the old step for long.
const universeTTL = time.Minute

// How long a listing is kept when one of the exchanges in it could not be
// read, and how long a listing read may take. See universe.
const (
	partialTTL          = 5 * time.Second
	universeReadTimeout = 20 * time.Second
)

// universe reads meta and the asset contexts, or returns the copy read inside
// the last minute.
//
// One request answers both questions, which listings exist and what each costs
// now, so instruments and tickers are built from the same read and never
// disagree about which coins are trading.
func (m *Market) universe(ctx context.Context) (map[domain.Symbol]market, []domain.Ticker, error) {
	m.mu.Lock()
	if m.loaded != nil && time.Since(m.loadedAt) < universeTTL {
		mk, tk := m.loaded, m.tickers
		m.mu.Unlock()
		return mk, tk, nil
	}
	m.mu.Unlock()

	// One reader at a time. Ten feeds opening together ask once.
	m.loadMu.Lock()
	defer m.loadMu.Unlock()
	m.mu.Lock()
	if m.loaded != nil && time.Since(m.loadedAt) < universeTTL {
		mk, tk := m.loaded, m.tickers
		m.mu.Unlock()
		return mk, tk, nil
	}
	m.mu.Unlock()

	// Read for everyone, so not on the asker's clock. Whichever request gets
	// here first does the reading for every caller queued behind it, and a
	// tab that navigated away, a sign-in redirect, cancelled that request and
	// with it the builder listing every other feed was waiting on. Kept to
	// its own deadline instead, so a venue that hangs still lets go.
	ctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), universeReadTimeout)
	defer cancel()

	mk, tk, err := m.readList(ctx, "", 0)
	if err != nil {
		return nil, nil, err
	}
	// The builder exchange is read after the main list and never in its way:
	// when it cannot be read, the crypto markets are still served, and the
	// next read tries again soon rather than a minute on; see partialTTL.
	partial := false
	for _, dex := range Dexes[1:] {
		idx, ok, err := m.dexIndex(ctx, dex)
		if err != nil {
			m.warn("hyperliquid builder exchange list unread", "dex", dex, "err", err)
			partial = true
			continue
		}
		if !ok {
			continue
		}
		bk, bt, err := m.readList(ctx, dex, idx)
		if err != nil {
			m.warn("hyperliquid builder exchange listing unread", "dex", dex, "err", err)
			partial = true
			continue
		}
		for s, v := range bk {
			mk[s] = v
		}
		tk = append(tk, bt...)
	}
	sort.Slice(tk, func(i, j int) bool { return tk[i].Symbol < tk[j].Symbol })

	// A listing missing an exchange is served, but kept only briefly: held
	// for the full minute it told every market on that exchange it was not
	// listed for a minute.
	at := time.Now()
	if partial {
		at = at.Add(partialTTL - universeTTL)
	}
	m.mu.Lock()
	m.loaded, m.tickers, m.loadedAt = mk, tk, at
	m.mu.Unlock()
	return mk, tk, nil
}

// readList reads one exchange's listing and its live figures.
func (m *Market) readList(ctx context.Context, dex string, dexIndex int) (map[domain.Symbol]market, []domain.Ticker, error) {
	req := map[string]string{"type": "metaAndAssetCtxs"}
	if dex != "" {
		req["dex"] = dex
	}
	var resp [2]jsonRaw
	if err := m.post(ctx, weightInfo, req, &resp); err != nil {
		return nil, nil, err
	}
	var mt meta
	if err := resp[0].decode(&mt); err != nil {
		return nil, nil, fmt.Errorf("hyperliquid meta %q: %w", dex, err)
	}
	var ctxs []assetCtx
	if err := resp[1].decode(&ctxs); err != nil {
		return nil, nil, fmt.Errorf("hyperliquid asset contexts %q: %w", dex, err)
	}
	return buildUniverse(mt, ctxs, dex, dexIndex)
}

// dexesTTL is how long the list of builder exchanges is trusted. An exchange's
// place in it is fixed once deployed, so this only bounds how late a new one
// is noticed.
const dexesTTL = time.Hour

// dexIndex is where perpDexs places a builder exchange, read at most once an
// hour.
func (m *Market) dexIndex(ctx context.Context, dex string) (int, bool, error) {
	m.mu.Lock()
	raw, at := m.dexes, m.dexesAt
	m.mu.Unlock()
	if raw == nil || time.Since(at) > dexesTTL {
		var got jsonRaw
		if err := m.post(ctx, weightInfo, map[string]string{"type": "perpDexs"}, &got); err != nil {
			return 0, false, err
		}
		raw = []byte(got)
		// Kept only once it reads. Kept as it came, an answer that would not
		// parse left every builder market unlisted until the cache ran out.
		idx, ok, err := DexIndex(raw, dex)
		if err != nil {
			return idx, ok, err
		}
		m.mu.Lock()
		m.dexes, m.dexesAt = raw, time.Now()
		m.mu.Unlock()
		return idx, ok, nil
	}
	return DexIndex(raw, dex)
}

// warn logs through the shared connection's logger, the one this adapter has.
func (m *Market) warn(msg string, args ...any) {
	if m.mux != nil && m.mux.log != nil {
		m.mux.log.Warn(msg, args...)
		return
	}
	slog.Warn(msg, args...)
}

// buildUniverse turns meta and its contexts into instruments and tickers.
//
// Pure, so the delisting filter, the tick rule and the margin ladders are
// tested from a captured answer rather than from the network.
func buildUniverse(mt meta, ctxs []assetCtx, dex string, dexIndex int) (map[domain.Symbol]market, []domain.Ticker, error) {
	if len(ctxs) != len(mt.Universe) {
		return nil, nil, fmt.Errorf("hyperliquid: %d markets but %d contexts", len(mt.Universe), len(ctxs))
	}
	tables, err := marginTables(mt.MarginTables)
	if err != nil {
		return nil, nil, err
	}

	out := make(map[domain.Symbol]market, len(mt.Universe))
	tickers := make([]domain.Ticker, 0, len(mt.Universe))
	for i, a := range mt.Universe {
		// A delisted coin keeps its slot, because the index is the asset id
		// every order names, but it trades nothing and has no chart.
		if a.IsDelisted || a.Name == "" {
			continue
		}
		c := ctxs[i]
		mark := parseF(c.MarkPx)
		step := math.Pow10(-a.SzDecimals)
		tick := TickFor(mark, a.SzDecimals)
		sym := SymbolOf(a.Name)
		class, _ := classOf(dex, a.Name)
		base := a.Name
		if dex != "" {
			// The ticker alone: the exchange is in Dex, and a label reading
			// "xyz:TSLA" is the wire's name leaking upward.
			base = strings.TrimPrefix(a.Name, dex+":")
		}
		inst := domain.Instrument{
			Symbol: sym, Base: base, Quote: Settle,
			Dex: dex, Class: class,
			TickSize: tick, StepSize: step, MinQty: step,
			// The venue refuses an order worth less than ten dollars, in
			// those words: "Order must have minimum value of $10".
			MinNotional:  10,
			ContractSize: 1,
			MaxLeverage:  a.MaxLeverage,
			OnlyIsolated: a.OnlyIsolated || a.MarginMode == "strictIsolated" || a.MarginMode == "noCross",
			// Margin may be added to a strictly isolated position and never
			// taken back out. "noCross" allows both.
			StrictIsolated: a.MarginMode == "strictIsolated",
		}
		// The venue sends a ticker and nothing else. A builder market's name is
		// trade.xyz's, from xyzNames; a coin's comes from the market cap
		// ranking, so the main list carries none here.
		inst.Name = nameOf(dex, a.Name)
		inst.PriceDp = domain.DecimalsFor(tick)
		inst.QtyDp = domain.DecimalsFor(step)
		out[sym] = market{coin: a.Name, dex: dex, index: AssetID(dexIndex, i), szDecimals: a.SzDecimals, inst: inst,
			tiers: ladderOf(tables, a.MarginTable)}

		last := parseF(c.MidPx)
		if last <= 0 {
			last = mark
		}
		// The day's move is the mark's, not the mid's, because that is how
		// Hyperliquid's own app reads it: BTC at +6.744% there was mark minus
		// prevDayPx to the digit, and the mid gave 6.750%. The price stays the
		// mid. The live watchlist takes its window's open as Last minus Change,
		// which carries the mark to mid gap with it, so its rows still move on
		// every trade and land on the venue's figure.
		prev := parseF(c.PrevDayPx)
		t := domain.Ticker{Symbol: sym, Last: last, QuoteVolume: parseF(c.DayNtlVlm)}
		if prev > 0 && mark > 0 && last > 0 {
			t.Change = mark - prev
			t.ChangePct = (mark - prev) / prev * 100
		}
		tickers = append(tickers, t)
	}
	sort.Slice(tickers, func(i, j int) bool { return tickers[i].Symbol < tickers[j].Symbol })
	return out, tickers, nil
}

// marginTables reads Hyperliquid's leverage ladders into this project's shape.
//
// The venue states each rung by where it starts, "from 150M notional, 20x". A
// LeverageTier states it by where it ends, so each rung's ceiling is the next
// one's floor and the last runs to the end of the number line.
//
// Maintenance margin is half the initial margin at the rung's maximum
// leverage, which is Hyperliquid's published rule, and the amounts that keep
// the requirement continuous between rungs are derived from those rates.
func marginTables(raw [][2]jsonRaw) (map[int][]domain.LeverageTier, error) {
	out := make(map[int][]domain.LeverageTier, len(raw))
	for _, pair := range raw {
		var id int
		if err := pair[0].decode(&id); err != nil {
			return nil, fmt.Errorf("hyperliquid margin table id: %w", err)
		}
		var body struct {
			MarginTiers []marginTier `json:"marginTiers"`
		}
		if err := pair[1].decode(&body); err != nil {
			return nil, fmt.Errorf("hyperliquid margin table %d: %w", id, err)
		}
		rungs := make([]domain.LeverageTier, 0, len(body.MarginTiers))
		for i, t := range body.MarginTiers {
			ceiling := math.MaxFloat64
			if i+1 < len(body.MarginTiers) {
				ceiling = parseF(body.MarginTiers[i+1].LowerBound)
			}
			rung := domain.LeverageTier{MaxNotional: ceiling, MaxLeverage: t.MaxLeverage}
			if t.MaxLeverage > 0 {
				rung.MaintMarginRate = 1 / (2 * float64(t.MaxLeverage))
			}
			rungs = append(rungs, rung)
		}
		domain.DeriveMaintAmounts(rungs)
		out[id] = rungs
	}
	return out, nil
}

// smallTables is where the listing stops spelling a margin table out. A table
// id under it is a single rung at that many times leverage, the venue's rule,
// and most markets name one: in a capture, 198 of 234.
const smallTables = 50

// ladderOf is the ladder a market's table id names.
func ladderOf(tables map[int][]domain.LeverageTier, id int) []domain.LeverageTier {
	if t, ok := tables[id]; ok {
		return t
	}
	if id <= 0 || id >= smallTables {
		return nil
	}
	return []domain.LeverageTier{{
		MaxNotional: math.MaxFloat64, MaxLeverage: id,
		MaintMarginRate: 1 / (2 * float64(id)),
	}}
}

// coin is the venue's name for a symbol, or an error naming the symbol when the
// venue does not list it.
//
// Every path that puts a coin on the wire comes through here. Hyperliquid
// answers a candle request for a coin it does not list with a bare 500, and a
// websocket subscription to one by closing the whole connection, so a symbol is
// checked against the listing before it is ever sent.
func (m *Market) coin(ctx context.Context, sym domain.Symbol) (market, error) {
	mk, _, err := m.universe(ctx)
	if err != nil {
		return market{}, err
	}
	got, ok := mk[domain.Symbol(strings.ToUpper(string(sym)))]
	if !ok {
		return market{}, fmt.Errorf("%s is not listed on Hyperliquid", sym)
	}
	return got, nil
}

func parseF(s string) float64 {
	v, err := strconv.ParseFloat(strings.TrimSpace(s), 64)
	if err != nil {
		return 0
	}
	return v
}

// Listing is one perpetual as an order names it: the venue's coin, the asset
// number on the wire, its size decimals, and the instrument the terminal sizes
// and validates against.
type Listing struct {
	Coin       string
	Dex        string
	Asset      int
	SzDecimals int
	Inst       domain.Instrument
	Tiers      []domain.LeverageTier
}

// ParseListings reads a metaAndAssetCtxs answer for one exchange into the
// listings by symbol. dexIndex is the exchange's place in perpDexs, zero for
// the main list, and offsets every asset number, see AssetID.
//
// The same reading the public side makes, exported for the signed side, which
// reads the listing from its own host: the testnet lists other coins under
// other asset numbers, and an order naming the mainnet's number there trades
// something else.
func ParseListings(raw []byte, dex string, dexIndex int) (map[domain.Symbol]Listing, error) {
	var resp [2]jsonRaw
	if err := json.Unmarshal(raw, &resp); err != nil {
		return nil, fmt.Errorf("hyperliquid listing: %w", err)
	}
	var mt meta
	if err := resp[0].decode(&mt); err != nil {
		return nil, fmt.Errorf("hyperliquid meta: %w", err)
	}
	var ctxs []assetCtx
	if err := resp[1].decode(&ctxs); err != nil {
		return nil, fmt.Errorf("hyperliquid asset contexts: %w", err)
	}
	mk, _, err := buildUniverse(mt, ctxs, dex, dexIndex)
	if err != nil {
		return nil, err
	}
	out := make(map[domain.Symbol]Listing, len(mk))
	for sym, m := range mk {
		out[sym] = Listing{Coin: m.coin, Dex: m.dex, Asset: m.index, SzDecimals: m.szDecimals, Inst: m.inst, Tiers: m.tiers}
	}
	return out, nil
}
