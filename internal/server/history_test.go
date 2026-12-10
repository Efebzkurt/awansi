package server

import (
	"fmt"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// The real account answers the history routes. The trading layer hands the
// server a wrapper that embeds it, so its methods are the wrapper's; if either
// drifted, the routes would answer every account as unsupported.
var _ historian = (*account.Account)(nil)

func TestAHistorySymbolIsReadOrRefused(t *testing.T) {
	for in, want := range map[string]string{"": "", "btcusdt": "BTCUSDT", " XRPUSDT ": "XRPUSDT", "1000PEPEUSDT": "1000PEPEUSDT"} {
		got, err := historySymbol(in)
		if err != nil || string(got) != want {
			t.Errorf("%q: %q %v, want %q", in, got, err, want)
		}
	}
	for _, bad := range []string{"BTC/USDT", "x", "BTC'X", "BTC USDT"} {
		if _, err := historySymbol(bad); err == nil {
			t.Errorf("%q was accepted", bad)
		}
	}
}

func TestAHistoryRangeIsReadOrRefused(t *testing.T) {
	now := time.UnixMilli(1_000_000_000)
	for _, c := range []struct {
		name     string
		from, to string
		ok       bool
		wantTo   int64
	}{
		{"a plain range", "100", "900", true, 900},
		{"one instant", "500", "500", true, 500},
		{"backwards", "900", "100", false, 0},
		{"no start", "", "900", false, 0},
		{"no end", "100", "", false, 0},
		{"not a number", "yesterday", "900", false, 0},
		{"negative", "-5", "900", false, 0},
		{"a clock a little ahead", "100", "1000030000", true, 1000030000},
		{"the future, clamped to now", "100", "9000000000", true, 1_000_000_000},
		{"starting in the future", "9000000000", "9000000001", false, 0},
	} {
		_, to, err := historyRange(c.from, c.to, now)
		if (err == nil) != c.ok {
			t.Errorf("%s: err = %v, want ok %v", c.name, err, c.ok)
			continue
		}
		if c.ok && to != c.wantTo {
			t.Errorf("%s: to = %d, want %d", c.name, to, c.wantTo)
		}
	}
}

// History covers the exchange connected with a working key. A key that has
// stopped working is left out rather than answered with an error for the list.
func TestHistoryCoversEveryConnectedVenue(t *testing.T) {
	if got := historyVenues([]store.Credential{
		{Venue: domain.Hyperliquid, Status: store.CredOK},
	}); fmt.Sprint(got) != "[hyperliquid]" {
		t.Errorf("venues %v, want [hyperliquid]", got)
	}
	if got := historyVenues([]store.Credential{
		{Venue: domain.Hyperliquid, Status: store.CredFailed},
	}); len(got) != 0 {
		t.Errorf("venues %v, want none for a failing key", got)
	}
}
