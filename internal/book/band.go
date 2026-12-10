package book

import (
	"sort"

	"github.com/efebzkurt/awansi/internal/domain"
)

// band is one rounded book as the venue last sent it, best first.
type band struct {
	bids, asks []domain.Level
}

func (b *Book) setBand(d domain.BookDelta) {
	if b.bands == nil {
		b.bands = make(map[float64]band, 3)
	}
	b.bands[d.Band] = band{
		bids: append([]domain.Level(nil), d.Bids...),
		asks: append([]domain.Level(nil), d.Asks...),
	}
}

func (b *Book) clearBands() { clear(b.bands) }

// extend lays one rounded book past the end of what is already held.
//
// `held` is one side, best first, and everything between its best and its last
// price is known exactly: a book lists every level with something on it, so a
// price it skips is empty. A band inside that span says nothing new and is left
// out. A band wholly past it is drawn at its own price. The one band that
// straddles the end is drawn with what `held` already has inside it taken off,
// which is what rests past the end in that band; less than nothing, a rounded
// book a few seconds older than the exact one, and it is left out.
//
// Bids are rounded down, so a bid band at p is [p, p+width). Asks are rounded
// up, so an ask band at p is (p-width, p].
func extend(held, rounded []domain.Level, w float64, bid bool) []domain.Level {
	for _, lv := range rounded {
		if lv.Size <= 0 {
			continue
		}
		if len(held) == 0 {
			held = append(held, lv)
			continue
		}
		eps := w * 1e-6
		edge := held[len(held)-1].Price
		var lo, hi float64
		if bid {
			lo, hi = lv.Price, lv.Price+w
			if lo >= edge-eps {
				continue
			}
			if hi <= edge+eps {
				held = append(held, lv)
				continue
			}
		} else {
			lo, hi = lv.Price-w, lv.Price
			if hi <= edge+eps {
				continue
			}
			if lo >= edge-eps {
				held = append(held, lv)
				continue
			}
		}
		inside := 0.0
		for _, h := range held {
			if bid && h.Price >= lo-eps && h.Price < hi-eps ||
				!bid && h.Price > lo+eps && h.Price <= hi+eps {
				inside += h.Size
			}
		}
		if rest := lv.Size - inside; rest > lv.Size*1e-9 {
			held = append(held, domain.Level{Price: lv.Price, Size: rest})
		}
	}
	return held
}

// banded is depth for a book with rounded books beside it: the exact levels,
// then each rounded book from the finest out, then the window and the count.
func (b *Book) banded(bidFloor, askCeil float64, n int) (bids, asks []domain.Level) {
	widths := make([]float64, 0, len(b.bands))
	for w := range b.bands {
		widths = append(widths, w)
	}
	// The finer book is laid down first.
	sort.Float64s(widths)

	bids = topN(b.bids, 0, len(b.bids), true)
	asks = topN(b.asks, 0, len(b.asks), false)
	for _, w := range widths {
		bids = extend(bids, b.bands[w].bids, w, true)
		asks = extend(asks, b.bands[w].asks, w, false)
	}
	return cut(bids, bidFloor, n, true), cut(asks, askCeil, n, false)
}

// cut is topN's window and count, for a side that is already in order.
func cut(side []domain.Level, limit float64, n int, descending bool) []domain.Level {
	if limit > 0 {
		for i, l := range side {
			if descending && l.Price < limit || !descending && l.Price > limit {
				side = side[:i]
				break
			}
		}
	}
	if len(side) > n {
		side = side[:n]
	}
	return side
}
