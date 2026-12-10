package book

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func lv(prices ...float64) []domain.Level {
	out := make([]domain.Level, len(prices))
	for i, p := range prices {
		out[i] = domain.Level{Price: p, Size: 1}
	}
	return out
}

// A top with no book behind it waits; it is five levels, not a book.
func TestATopWaitsForAWholeBook(t *testing.T) {
	m := NewMaintainer("BTCUSDC", &SnapshotSequencer{})
	if got := m.Apply(domain.BookDelta{Top: true, Bids: lv(99), Asks: lv(101)}); got != Buffer {
		t.Fatalf("a top before any snapshot was %v, want buffer", got)
	}
	if bids, asks := m.Depth(10); len(bids) != 0 || len(asks) != 0 {
		t.Errorf("a top alone drew a book: %v %v", bids, asks)
	}
}

// The top replaces the levels it covers and leaves the depth past them.
func TestATopRestatesTheTouchAndKeepsTheDepth(t *testing.T) {
	m := NewMaintainer("BTCUSDC", &SnapshotSequencer{})
	m.Apply(domain.BookDelta{Snapshot: true,
		Bids: lv(100, 99, 98, 97, 96, 95, 94),
		Asks: lv(101, 102, 103, 104, 105, 106, 107),
	})

	// Price moved up a dollar. 100 and 101 went, 102 is now the ask, and
	// nothing past 98 on the bid or 104 on the ask was said.
	if got := m.Apply(domain.BookDelta{Top: true,
		Bids: lv(101.5, 99.5, 99, 98.5, 98),
		Asks: lv(102, 102.5, 103, 103.5, 104),
	}); got != Apply {
		t.Fatalf("a top on a held book was %v, want apply", got)
	}

	bids, asks := m.Depth(20)
	wantBids := []float64{101.5, 99.5, 99, 98.5, 98, 97, 96, 95, 94}
	wantAsks := []float64{102, 102.5, 103, 103.5, 104, 105, 106, 107}
	if !samePrices(bids, wantBids) {
		t.Errorf("bids %v, want %v: the old 100 has to go and 97 down has to stay", prices(bids), wantBids)
	}
	if !samePrices(asks, wantAsks) {
		t.Errorf("asks %v, want %v: 101 has to go, it is inside the new touch", prices(asks), wantAsks)
	}
}

// A whole book is a whole book: the depth a top left behind does not survive
// the next snapshot.
func TestASnapshotAfterATopReplacesEverything(t *testing.T) {
	m := NewMaintainer("BTCUSDC", &SnapshotSequencer{})
	m.Apply(domain.BookDelta{Snapshot: true, Bids: lv(100, 99, 98), Asks: lv(101, 102, 103)})
	m.Apply(domain.BookDelta{Top: true, Bids: lv(100), Asks: lv(101)})
	m.Apply(domain.BookDelta{Snapshot: true, Bids: lv(50), Asks: lv(51)})
	bids, asks := m.Depth(20)
	if !samePrices(bids, []float64{50}) || !samePrices(asks, []float64{51}) {
		t.Errorf("book after a snapshot: %v %v", prices(bids), prices(asks))
	}
}

func prices(ls []domain.Level) []float64 {
	out := make([]float64, len(ls))
	for i, l := range ls {
		out[i] = l.Price
	}
	return out
}

func samePrices(ls []domain.Level, want []float64) bool {
	if len(ls) != len(want) {
		return false
	}
	for i := range ls {
		if ls[i].Price != want[i] {
			return false
		}
	}
	return true
}
