// Package venues builds the adapters the daemon serves: each venue's public
// market data, and its signed trader for one user's key.
//
// Kept separate so the dependency graph stays a tree: internal/exchange holds
// the interface and imports nothing but domain types; the venue package
// imports the interface; this imports the venue. Nothing imports this except
// the daemon's wiring.
package venues

import (
	"fmt"
	"log/slog"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
	hltrader "github.com/efebzkurt/awansi/internal/exchange/hyperliquid/trader"
	"github.com/efebzkurt/awansi/internal/exchange/propr"
	"github.com/efebzkurt/awansi/internal/secrets"
)

// All builds every market adapter this terminal can read.
//
// Constructed once at startup and shared by every feed and every user: market
// data is public, and none of these holds anything per-account. The private
// half lives in internal/account, keyed by user, and the two never mix.
func All() map[domain.Venue]exchange.Market {
	out := map[domain.Venue]exchange.Market{
		domain.Hyperliquid: hyperliquid.Shared(),
	}
	// Hyperliquid's own data under Propr's name, on a daemon that serves
	// Propr. See propr.Market.
	if domain.ProprOn() {
		out[domain.Propr] = propr.Shared()
	}
	return out
}

// Default is the venue anything without one of its own is read on: a signed
// out visitor, or somebody who has connected nothing, still gets a chart.
const Default = domain.Hyperliquid

// Tradable reports whether this terminal can trade a venue, which is whether
// Trader can build one for it. A venue can have market data and no trader.
func Tradable(v domain.Venue) bool {
	switch v {
	case domain.Hyperliquid:
		return true
	case domain.Propr:
		return domain.ProprOn()
	}
	return false
}

// Trader builds the signed client for one user's key on one venue.
//
// Built per account, unlike the markets above: it holds the user's key and
// state about their account. sandbox points it at the venue's testnet.
func Trader(v domain.Venue, sec secrets.Secret, sandbox bool, log *slog.Logger) (exchange.Trader, error) {
	switch v {
	case domain.Hyperliquid:
		// Not returned directly: a nil *Trader inside the interface is not a
		// nil interface, and the caller's err check would be the only thing
		// standing between it and a panic.
		t, err := hltrader.New(v, sec, sandbox, log)
		if err != nil {
			return nil, err
		}
		return t, nil
	case domain.Propr:
		if !domain.ProprOn() {
			break
		}
		t, err := propr.New(sec, log)
		if err != nil {
			return nil, err
		}
		return t, nil
	}
	return nil, fmt.Errorf("%s cannot be traded from this terminal", v)
}
