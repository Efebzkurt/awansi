package server

import (
	"math"

	"github.com/efebzkurt/awansi/internal/domain"
)

// How many bands each side of the book is sent as.
//
// The ladder shows thirteen either side of the touch and the book thirteen; sixty
// leaves room to look further out without the frame growing with the grouping.
const depthBands = 60

// groupLevels adds neighbouring prices together into bands `step` wide.
//
// Bids round down and asks round up, so a band always names a price at least as good
// as everything inside it: the 77,000 bid band holds every bid from 77,000 up. The
// browser groups by the same rule, and has to, a level that moved rows when the
// server started doing this instead would be a level nobody could point at.
//
// The input is sorted best-first, so a band is a run rather than something to look up,
// and the walk stops as soon as it has enough of them.
//
// The epsilon earns its place: 77000.1 / 0.1 is 770000.9999999999 in binary floating
// point, and a bare Floor puts that level a whole tick below where it rests.
func groupLevels(in []domain.Level, step float64, up bool, max int) []domain.Level {
	if step <= 0 {
		if len(in) > max {
			return in[:max]
		}
		return in
	}

	out := make([]domain.Level, 0, max)
	var band float64
	for _, l := range in {
		k := math.Floor(l.Price/step + 1e-6)
		if up {
			k = math.Ceil(l.Price/step - 1e-6)
		}
		if len(out) == 0 || k != band {
			if len(out) == max {
				break
			}
			out = append(out, domain.Level{Price: k * step})
			band = k
		}
		out[len(out)-1].Size += l.Size
	}
	return out
}
