package account

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// leverageTTL is how long a venue's leverage ladder is trusted.
//
// Long: these change when a venue revises its risk limits, which is a
// scheduled, announced, occasional thing, not something that moves during a
// session.
const leverageTTL = 6 * time.Hour

// marginTypeTTL is how long the per-market margin types are trusted.
//
// Short, unlike the leverage ladder above it. The ladder changes when a venue
// revises its risk limits, on a schedule it announces; this changes whenever
// somebody flips a switch, here or in Hyperliquid's own app, and a stale reading
// puts the wrong one of two words on screen next to a control that acts on it.
const marginTypeTTL = 2 * time.Minute

// refreshSettings reads every market's margin type and leverage from the venue,
// unless the last reading is recent enough to trust.
//
// Per user and per symbol, like the ladder, and for the same reason it cannot
// live in the shared instrument cache: reading it needs this account's
// signature, and the answer is about this account.
func (a *Account) refreshSettings(ctx context.Context) {
	a.mu.RLock()
	fresh := a.settings != nil && time.Since(a.settingsAt) < marginTypeTTL
	a.mu.RUnlock()
	if fresh {
		return
	}

	settings, err := a.trader.MarketSettings(ctx)
	if err != nil {
		// Not worth failing a page load over, and there is no safe guess to
		// make: the controls show nothing rather than claiming a market is
		// cross, or at some leverage, when nobody knows.
		a.log.Debug("market settings", "err", err)
		return
	}

	a.mu.Lock()
	a.settings, a.settingsAt = settings, time.Now()
	a.mu.Unlock()
}

// MarginTypes is how each market is margined, cross or isolated. nil when the
// venue has never answered.
func (a *Account) MarginTypes(ctx context.Context) map[domain.Symbol]string {
	a.refreshSettings(ctx)
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.settings == nil {
		return nil
	}
	out := make(map[domain.Symbol]string, len(a.settings))
	for sym, s := range a.settings {
		if s.MarginMode != "" {
			out[sym] = s.MarginMode
		}
	}
	return out
}

// Leverages is each market's leverage as the venue has it set. nil when the
// venue has never answered.
//
// Per market because that is the only scope the venue gives it: there is no
// account-wide leverage, and a pair nobody has touched is at the venue's own
// default rather than at whatever another pair was set to.
func (a *Account) Leverages(ctx context.Context) map[domain.Symbol]int {
	a.refreshSettings(ctx)
	a.mu.RLock()
	defer a.mu.RUnlock()
	if a.settings == nil {
		return nil
	}
	out := make(map[domain.Symbol]int, len(a.settings))
	for sym, s := range a.settings {
		if s.Leverage > 0 {
			out[sym] = s.Leverage
		}
	}
	return out
}

// MarketSetting is one market's margin mode and leverage, read from the venue
// when this account does not know them yet.
//
// What refreshSettings reads is learned from positions, so a market with
// nothing open had no setting here at all. That hid the margin mode control on
// exactly the markets where the mode can be changed, since a venue refuses
// the change while a position is open.
func (a *Account) MarketSetting(ctx context.Context, sym domain.Symbol) (domain.MarketSetting, error) {
	a.mu.RLock()
	s, known := a.settings[sym]
	a.mu.RUnlock()
	if known && s.MarginMode != "" && s.Leverage > 0 {
		return s, nil
	}
	got, err := a.trader.MarketSetting(ctx, sym)
	if err != nil {
		return domain.MarketSetting{}, err
	}
	a.noteSetting(sym, func(s *domain.MarketSetting) { *s = got })
	return got, nil
}

// NoteMarginType records a change this terminal just made at the venue.
//
// Without it the control would go on showing the old word for up to
// marginTypeTTL after a press that succeeded, which reads as a press that did
// nothing and invites a second one.
func (a *Account) NoteMarginType(sym domain.Symbol, mode string) {
	a.noteSetting(sym, func(s *domain.MarketSetting) { s.MarginMode = mode })
}

// NoteLeverage is NoteMarginType for the other half of a market's settings.
func (a *Account) NoteLeverage(sym domain.Symbol, lev int) {
	a.noteSetting(sym, func(s *domain.MarketSetting) { s.Leverage = lev })
}

func (a *Account) noteSetting(sym domain.Symbol, change func(*domain.MarketSetting)) {
	a.mu.Lock()
	defer a.mu.Unlock()
	if a.settings == nil {
		a.settings = make(map[domain.Symbol]domain.MarketSetting, 1)
	}
	s := a.settings[sym]
	change(&s)
	a.settings[sym] = s
}

// LeverageTiers is every market's leverage ladder, cached.
//
// Signed, and therefore per user, which is exactly why it cannot live in the
// shared public instrument cache: the request needs a credential.
func (a *Account) LeverageTiers(ctx context.Context) map[domain.Symbol][]domain.LeverageTier {
	a.mu.RLock()
	cached, at := a.levTiers, a.levAt
	a.mu.RUnlock()
	if cached != nil && time.Since(at) < leverageTTL {
		return cached
	}

	tiers, err := a.trader.LeverageTiers(ctx)
	if err != nil {
		// Not worth failing a page load over. The caller falls back to whatever
		// the public instrument list said, which is right on two venues out of
		// three and conservative on the third.
		a.log.Debug("leverage limits", "err", err)
		return cached
	}

	a.mu.Lock()
	a.levTiers, a.levAt = tiers, time.Now()
	a.mu.Unlock()
	return tiers
}

// LeverageLimits is the per-symbol leverage ceiling: the top rung of each
// ladder, read off the same cache.
func (a *Account) LeverageLimits(ctx context.Context) map[domain.Symbol]int {
	tiers := a.LeverageTiers(ctx)
	if tiers == nil {
		return nil
	}
	out := make(map[domain.Symbol]int, len(tiers))
	for sym, ladder := range tiers {
		if lev := domain.CeilingOf(ladder); lev > 0 {
			out[sym] = lev
		}
	}
	return out
}
