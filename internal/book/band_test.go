package book

import (
	"math"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func sized(pairs ...float64) []domain.Level {
	out := make([]domain.Level, 0, len(pairs)/2)
	for i := 0; i+1 < len(pairs); i += 2 {
		out = append(out, domain.Level{Price: pairs[i], Size: pairs[i+1]})
	}
	return out
}

func sameLevels(got, want []domain.Level) bool {
	if len(got) != len(want) {
		return false
	}
	for i := range got {
		if math.Abs(got[i].Price-want[i].Price) > 1e-9 || math.Abs(got[i].Size-want[i].Size) > 1e-9 {
			return false
		}
	}
	return true
}

// A ZEC-shaped book: the exact twenty levels reach a couple of dollars, and two
// rounded books reach further. Each rounded level is drawn only past where the
// finer book ends, and the one band that straddles that edge is drawn with what
// the finer book already counted taken off it.
func bandedBook() *Maintainer {
	m := NewMaintainer("ZECUSDC", &SnapshotSequencer{})
	m.Apply(domain.BookDelta{Snapshot: true,
		Bids: sized(1394.5, 1, 1394.0, 1, 1393.2, 2),
		Asks: sized(1394.6, 1, 1395.0, 1, 1395.8, 2),
	})
	// A dollar a band, which is four figures on ZEC. Bids are rounded down, so 1393
	// is everything in [1393, 1394); asks up, so 1396 is (1395, 1396].
	m.Apply(domain.BookDelta{Band: 1,
		Bids: sized(1394, 2, 1393, 5, 1392, 4, 1391, 1),
		Asks: sized(1395, 2, 1396, 5, 1397, 4, 1398, 1),
	})
	// Ten dollars a band.
	m.Apply(domain.BookDelta{Band: 10,
		Bids: sized(1390, 20, 1380, 30),
		Asks: sized(1400, 20, 1410, 30),
	})
	return m
}

func TestRoundedBooksReachPastTheExactOne(t *testing.T) {
	bids, asks := bandedBook().Depth(100)

	wantBids := sized(1394.5, 1, 1394.0, 1, 1393.2, 2, 1393, 3, 1392, 4, 1391, 1, 1390, 8, 1380, 30)
	wantAsks := sized(1394.6, 1, 1395.0, 1, 1395.8, 2, 1396, 3, 1397, 4, 1398, 1, 1400, 8, 1410, 30)
	if !sameLevels(bids, wantBids) {
		t.Errorf("bids\n got %v\nwant %v", bids, wantBids)
	}
	if !sameLevels(asks, wantAsks) {
		t.Errorf("asks\n got %v\nwant %v", asks, wantAsks)
	}
}

// The exact book arrives every few seconds as a whole, and replacing it must
// not throw the rounded ones away with it.
func TestAnExactBookKeepsTheRoundedOnes(t *testing.T) {
	m := bandedBook()
	m.Apply(domain.BookDelta{Snapshot: true,
		Bids: sized(1394.5, 1, 1394.0, 1, 1393.2, 2),
		Asks: sized(1394.6, 1, 1395.0, 1, 1395.8, 2),
	})
	bids, _ := m.Depth(100)
	if n := len(bids); n == 0 || bids[n-1].Price != 1380 {
		t.Errorf("a new exact book dropped the rounded depth: %v", bids)
	}
}

// A rounded book is never the exact one: it does not replace the exact levels
// and does not count as a book that can be shown on its own.
func TestARoundedBookIsNotASnapshot(t *testing.T) {
	m := NewMaintainer("ZECUSDC", &SnapshotSequencer{})
	m.Apply(domain.BookDelta{Band: 1, Bids: sized(1394, 2), Asks: sized(1395, 2)})
	if m.Ready() {
		t.Error("a rounded book alone made the book ready")
	}
	m.Apply(domain.BookDelta{Snapshot: true, Bids: sized(1394.5, 1), Asks: sized(1394.6, 1)})
	bid, ask := m.Best()
	if bid.Price != 1394.5 || ask.Price != 1394.6 {
		t.Errorf("touch %v / %v, want the exact book's", bid.Price, ask.Price)
	}
}

// Rounded books are a few seconds apart from the exact one. When the band that
// straddles the edge holds less than the exact book already counted inside it,
// it is dropped rather than drawn with a negative size.
func TestAStaleStraddlingBandIsDropped(t *testing.T) {
	m := NewMaintainer("ZECUSDC", &SnapshotSequencer{})
	m.Apply(domain.BookDelta{Snapshot: true, Bids: sized(1393.5, 4, 1393.2, 4), Asks: sized(1394.6, 1)})
	m.Apply(domain.BookDelta{Band: 1, Bids: sized(1393, 3, 1392, 1), Asks: nil})
	bids, _ := m.Depth(100)
	want := sized(1393.5, 4, 1393.2, 4, 1392, 1)
	if !sameLevels(bids, want) {
		t.Errorf("bids\n got %v\nwant %v", bids, want)
	}
}

// The window a ladder asks for is a span of price, and it cuts the rounded
// depth the same way it cuts the exact one.
func TestTheWindowCutsTheRoundedDepth(t *testing.T) {
	bids, asks := bandedBook().DepthWithin(5, 100)
	if n := len(bids); n == 0 || bids[n-1].Price != 1390 {
		t.Errorf("bids within $5 of 1394.5 end at %v, want 1390", bids)
	}
	if n := len(asks); n == 0 || asks[n-1].Price != 1398 {
		t.Errorf("asks within $5 of 1394.6 end at %v, want 1398", asks)
	}
}
