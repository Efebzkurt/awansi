package trader

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Every status the archive holds, and whether the venue can still change the
// order. The unknown one is not final, which is the safe direction.
func TestWhichStatusesAreFinal(t *testing.T) {
	for _, c := range []struct {
		kind   domain.OrderKind
		status string
		final  bool
	}{
		{domain.OrderKindPlain, "NEW", false},
		{domain.OrderKindPlain, "PARTIALLY_FILLED", false},
		{domain.OrderKindPlain, "FILLED", true},
		{domain.OrderKindPlain, "CANCELED", true},
		{domain.OrderKindPlain, "REJECTED", true},
		{domain.OrderKindPlain, "EXPIRED", true},
		{domain.OrderKindPlain, "open", false},
		{domain.OrderKindPlain, "filled", true},
		{domain.OrderKindPlain, "triggered", true},
		{domain.OrderKindPlain, "marginCanceled", true},
		{domain.OrderKindPlain, "SOMETHING_NEW", false},
	} {
		o := domain.OrderRecord{Kind: c.kind, Status: c.status}
		if o.Final() != c.final {
			t.Errorf("%s %s: final = %v, want %v", c.kind, c.status, o.Final(), c.final)
		}
	}
}
