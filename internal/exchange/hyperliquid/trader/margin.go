package trader

import (
	"context"
	"fmt"

	"github.com/efebzkurt/awansi/internal/domain"
)

// positionMarginAnswer reads the venue's reply to a margin change.
//
// The venue's own sentence where it gave one, named for the direction it was
// asked to go, which is how a refused leverage change reads. No table of codes:
// a translation keyed on a code nobody has watched arrive is a bug waiting to
// happen. See docs/venue-risks.md.
//
// A timeout is wrapped as it came, so ErrNoAnswer stays reachable: a margin
// change that did not answer may well have landed.
func positionMarginAnswer(v domain.Venue, sym domain.Symbol, delta float64, err error) error {
	if err == nil {
		return nil
	}
	doing, way := "adding margin to", "add margin to"
	if delta < 0 {
		doing, way = "taking margin off", "take margin off"
	}
	if said := venueSaid(err); said != "" {
		return fmt.Errorf("%s would not %s %s: %s", v, way, sym, said)
	}
	return fmt.Errorf("%s: %s %s: %w", v, doing, sym, err)
}

// SetMarginType puts one symbol into cross or isolated, if it is not there.
//
// Per symbol, because that is what the venue offers: there is no account level
// cross-or-isolated switch to throw, and the account's preference is applied
// one market at a time as orders reach them.
func (t *Trader) SetMarginType(ctx context.Context, sym domain.Symbol, mode string) error {
	if mode == "" {
		return nil
	}
	if mode != domain.MarginCross && mode != domain.MarginIsolated {
		return fmt.Errorf("margin mode %q is neither %s nor %s",
			mode, domain.MarginCross, domain.MarginIsolated)
	}
	return t.hlSetMarginType(ctx, sym, mode)
}

// AdjustMargin adds margin to an isolated position, or takes it off.
//
// `delta` is signed: positive adds, negative removes. The amount is in the
// market's margin asset, not in contracts, and the whole point of the control
// is that it moves the liquidation price without touching the size.
//
// Isolated only, because that is the only kind of position that has a margin of
// its own. The caller checks that before asking, so that the reader gets a
// sentence about their position rather than the venue's code.
//
// Not idempotent, and cannot be made so: the venue takes a delta rather than a
// balance, so a second send is a second transfer rather than a repeat of the
// first. A request that times out has to be looked at before it is tried again,
// which is why ErrNoAnswer survives positionMarginAnswer intact and why nothing
// in this codebase retries this call.
func (t *Trader) AdjustMargin(ctx context.Context, sym domain.Symbol, delta float64) error {
	return t.hlAdjustMargin(ctx, sym, delta)
}
