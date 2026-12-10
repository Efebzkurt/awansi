package candles

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// A range chart is built from the venue's candles and then fed by the socket.
// Whatever traded in between used to be dropped, and the first live bar opened
// at a price the chart had never reached: a jump at the join on every range
// chart after every daemon restart. Continue folds the prints the feed held
// while the history was built.

func trades(at0 int64, prices ...float64) []domain.Trade {
	out := make([]domain.Trade, len(prices))
	for i, p := range prices {
		out[i] = domain.Trade{Price: p, Qty: 1, AtMS: at0 + int64(i)}
	}
	return out
}

// The prints are folded, and a history walked out of candles has no real last
// print to overlap, so the join stays a gap.
func TestContinueFoldsTheLivePrintsAndKeepsTheGap(t *testing.T) {
	a := newRangeT(t, 10)
	a.Backfill([]Bar{
		{OpenMS: 0, Open: 100, High: 112, Low: 99, Close: 110, Volume: 5},
		{OpenMS: 60000, Open: 110, High: 125, Low: 108, Close: 121, Volume: 5},
	})
	if n := a.Continue(trades(200000, 121, 122)); n != 2 {
		t.Fatalf("folded %d live prints, want 2", n)
	}
	f := a.Forming()
	if f == nil || f.Close != 122 {
		t.Fatalf("forming bar %+v: the live prints are not on the chart", f)
	}
	if !f.Gapped {
		t.Fatalf("forming bar %+v: a candle history cannot prove there was no hole", f)
	}
}
