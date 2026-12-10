package trader

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A protective leg is a position TP/SL: it closes whatever is open when it
// fires, so a stop set on a position stays true when the position grows.
// Getting this wrong does not produce an error, it produces a stop covering
// half of what you hold on a chart drawing one line across all of it.
func TestProtectiveLegsCloseTheWholePosition(t *testing.T) {
	sl := protectiveLeg(domain.PurposeSL, domain.Sell, 0.002, 61200)
	if sl.trigger != 61200 || sl.tpsl != "sl" {
		t.Errorf("stop leg %+v: want an sl trigger at 61200", sl)
	}
	if !sl.wholePosition || !sl.reduceOnly || !sl.market {
		t.Errorf("stop leg %+v: want a reduce-only market trigger on the whole position", sl)
	}
	if sl.side != domain.Sell || sl.qty != 0.002 {
		t.Errorf("stop leg %+v: want the exit side and the position's size", sl)
	}
	if tp := protectiveLeg(domain.PurposeTP, domain.Buy, 1, 70000); tp.tpsl != "tp" || tp.trigger != 70000 {
		t.Errorf("target leg %+v: want a tp trigger at 70000", tp)
	}
}
