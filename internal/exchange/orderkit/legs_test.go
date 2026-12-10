package orderkit

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// What moving one level does to the other. The stop moving used to cancel and
// re-place the target beside it too: two requests, two toasts, and a moment with
// no target at the venue, for a level nobody touched.
func TestLegPlanReplacesOnlyTheLevelThatChanged(t *testing.T) {
	tp := domain.Order{VenueOrderID: "T1", Purpose: domain.PurposeTP, TriggerPrice: 0.08069}
	sl := domain.Order{VenueOrderID: "S1", Purpose: domain.PurposeSL, TriggerPrice: 0.08006}
	held := []domain.Order{tp, sl}

	// The target asked for where it already rests: kept.
	if cancel, place := LegPlan(held, domain.PurposeTP, 0.08069); len(cancel) != 0 || place {
		t.Errorf("unchanged target: cancel %v, place %v, want neither", cancel, place)
	}
	// The stop moved: its old order goes and a new one is placed.
	if cancel, place := LegPlan(held, domain.PurposeSL, 0.07990); len(cancel) != 1 || cancel[0].VenueOrderID != "S1" || !place {
		t.Errorf("moved stop: cancel %v, place %v, want S1 withdrawn and a new one placed", cancel, place)
	}
	// The stop removed: withdrawn, nothing placed.
	if cancel, place := LegPlan(held, domain.PurposeSL, 0); len(cancel) != 1 || place {
		t.Errorf("removed stop: cancel %v, place %v, want S1 withdrawn only", cancel, place)
	}
	// A target where there was none: placed, nothing withdrawn.
	if cancel, place := LegPlan([]domain.Order{sl}, domain.PurposeTP, 0.081); len(cancel) != 0 || !place {
		t.Errorf("new target: cancel %v, place %v, want a placement only", cancel, place)
	}
	// Nothing held and nothing wanted: nothing to do.
	if cancel, place := LegPlan(nil, domain.PurposeTP, 0); len(cancel) != 0 || place {
		t.Errorf("no target either way: cancel %v, place %v", cancel, place)
	}
}

// Two of a kind is a duplicate, even when one sits at the price asked for: both
// go and one is placed, so what is left is exactly one.
func TestLegPlanClearsADuplicate(t *testing.T) {
	held := []domain.Order{
		{VenueOrderID: "S1", Purpose: domain.PurposeSL, TriggerPrice: 0.08006},
		{VenueOrderID: "S2", Purpose: domain.PurposeSL, TriggerPrice: 0.07900},
	}
	if cancel, place := LegPlan(held, domain.PurposeSL, 0.08006); len(cancel) != 2 || !place {
		t.Errorf("duplicate stops: cancel %v, place %v, want both withdrawn and one placed", cancel, place)
	}
}

// The venue's price and the tick-rounded one arrive through different parsing,
// and a float that differs in its last bits is the same price.
func TestSamePriceIgnoresFloatNoise(t *testing.T) {
	if !SamePrice(0.1+0.2, 0.3) {
		t.Error("0.1+0.2 and 0.3 were treated as different prices")
	}
	if SamePrice(0.08006, 0.08007) {
		t.Error("two ticks apart were treated as the same price")
	}
}
