package trader

import (
	"context"
	"fmt"
	"strings"
	"time"

	"encoding/json"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// warmTimeout bounds loading the symbol map, which callTimeout cannot.
//
// Everything else here is one signed request and twenty seconds is generous
// for one. Loading markets is not that: it is a public download of every
// listing the venue has, and the parse that follows it, and on two cores that
// is a different order of cost. Bounded at twenty seconds it did not arrive
// late, it failed, and because the venue is asked for a balance before
// anything else, what failed was the number in the header.
const warmTimeout = 90 * time.Second

// market is one listing as an order names it.
type market struct {
	// coin is the venue's name for it, kPEPE with its lower case k, and
	// asset the number a signed action calls it by.
	coin  string
	asset int
	// dex is the builder exchange it lists on, "" for the main list.
	dex string
	// szDecimals is how many decimals a size may have, which also bounds the
	// price's. See hyperliquid.PriceWire.
	szDecimals int
	inst       domain.Instrument
}

// Markets loads and caches the venue's tradable instruments.
//
// Also the symbol map. Translation is done from the venue's own listing rather
// than by rewriting strings: Hyperliquid's kPEPE is a thousand PEPE, and no
// amount of string surgery discovers that.
func (t *Trader) Markets(ctx context.Context) (map[domain.Symbol]domain.Instrument, error) {
	t.mu.RLock()
	loaded := t.loaded
	t.mu.RUnlock()

	if !loaded {
		if err := t.loadMarkets(ctx); err != nil {
			return nil, err
		}
	}

	t.mu.RLock()
	defer t.mu.RUnlock()
	out := make(map[domain.Symbol]domain.Instrument, len(t.markets))
	for sym, m := range t.markets {
		out[sym] = m.inst
	}
	return out, nil
}

// Warm loads the symbol map before anything is waiting on it.
//
// Called once when the connection opens, so the first order does not wait on
// the listing, and does not spend its own budget fetching it.
func (t *Trader) Warm(ctx context.Context) error {
	t.mu.RLock()
	loaded := t.loaded
	t.mu.RUnlock()
	if loaded {
		return nil
	}
	return t.loadMarketsWithin(ctx, warmTimeout)
}

func (t *Trader) loadMarkets(ctx context.Context) error {
	return t.loadMarketsWithin(ctx, callTimeout)
}

func (t *Trader) loadMarketsWithin(ctx context.Context, budget time.Duration) error {
	cctx, cancel := context.WithTimeout(ctx, budget)
	defer cancel()

	markets, err := sharedMarkets.get(cctx, t.hl.base, t.readMarkets)
	if err != nil {
		return err
	}
	t.mu.Lock()
	t.markets, t.loaded = markets, true
	t.mu.Unlock()
	return nil
}

// readMarkets reads the whole listing from this trader's host: the main list,
// then each builder exchange.
func (t *Trader) readMarkets(cctx context.Context) (map[domain.Symbol]market, bool, error) {

	// The listing is read from this trader's own host, not shared with the
	// public side: the testnet lists other coins under other asset numbers, and
	// an order naming the mainnet's number there trades something else.
	listings, err := t.readListing(cctx, "", 0)
	if err != nil {
		return nil, false, fmt.Errorf("%s: loading markets: %w", t.venue, err)
	}
	partial := false
	// The builder exchanges after it, each placed by this host's own perpDexs:
	// the testnet deploys others, or the same ones in other places. One that
	// cannot be read leaves its markets unlisted here, and an order for one is
	// refused as unlisted rather than sent under a wrong number.
	for _, dex := range hyperliquid.Dexes[1:] {
		idx, ok, err := t.dexIndex(cctx, dex)
		if err != nil {
			t.log.Warn("hyperliquid builder exchange list unread", "dex", dex, "err", err)
			partial = true
			continue
		}
		if !ok {
			continue
		}
		more, err := t.readListing(cctx, dex, idx)
		if err != nil {
			t.log.Warn("hyperliquid builder exchange listing unread", "dex", dex, "err", err)
			partial = true
			continue
		}
		for s, l := range more {
			listings[s] = l
		}
	}

	markets := make(map[domain.Symbol]market, len(listings))
	for sym, l := range listings {
		inst := l.Inst
		// The base as the rest of the terminal compares symbols, upper case,
		// and no minimum beyond the step: the venue's is in dollars, which
		// MinNotional carries.
		inst.Base = strings.ToUpper(inst.Base)
		inst.MinQty = 0
		markets[sym] = market{coin: l.Coin, dex: l.Dex, asset: l.Asset, szDecimals: l.SzDecimals, inst: inst}
	}

	if len(markets) == 0 {
		return nil, false, fmt.Errorf("%s: no tradable perpetuals in the market list", t.venue)
	}
	return markets, partial, nil
}

// readListing reads one exchange's listing from this trader's host.
func (t *Trader) readListing(ctx context.Context, dex string, dexIndex int) (map[domain.Symbol]hyperliquid.Listing, error) {
	req := map[string]any{"type": "metaAndAssetCtxs"}
	if dex != "" {
		req["dex"] = dex
	}
	hyperliquid.Budget.Spend(20)
	var raw json.RawMessage
	if err := t.hl.info(ctx, req, &raw); err != nil {
		return nil, err
	}
	return hyperliquid.ParseListings(raw, dex, dexIndex)
}

// dexIndex is where this host's perpDexs places a builder exchange.
func (t *Trader) dexIndex(ctx context.Context, dex string) (int, bool, error) {
	hyperliquid.Budget.Spend(20)
	var raw json.RawMessage
	if err := t.hl.info(ctx, map[string]any{"type": "perpDexs"}, &raw); err != nil {
		return 0, false, err
	}
	return hyperliquid.DexIndex(raw, dex)
}

// dexes is every exchange this trader has markets on, the main list first.
// What is asked per exchange, the account state and the open orders, is asked
// of these.
func (t *Trader) dexes() []string {
	t.mu.RLock()
	defer t.mu.RUnlock()
	seen := map[string]bool{"": true}
	out := []string{""}
	for _, d := range hyperliquid.Dexes[1:] {
		for _, m := range t.markets {
			if m.dex == d && !seen[d] {
				seen[d] = true
				out = append(out, d)
			}
		}
	}
	return out
}

// resolve maps a normalised symbol to what this venue calls it.
func (t *Trader) resolve(ctx context.Context, sym domain.Symbol) (market, error) {
	t.mu.RLock()
	m, ok := t.markets[sym]
	loaded := t.loaded
	t.mu.RUnlock()
	if ok {
		return m, nil
	}
	if !loaded {
		if err := t.loadMarkets(ctx); err != nil {
			return market{}, err
		}
		t.mu.RLock()
		m, ok = t.markets[sym]
		t.mu.RUnlock()
		if ok {
			return m, nil
		}
	}
	// Not an error to paper over: a symbol one venue lists and another does not
	// is normal, and the honest answer lets the UI say so.
	return market{}, fmt.Errorf("%s does not list %s", t.venue, sym)
}
