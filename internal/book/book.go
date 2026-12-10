// Package book maintains a local order book from a snapshot plus a stream of
// deltas, and refuses to guess when it loses its place.
//
// The hard part is not applying updates, it is knowing whether the book you
// hold is still the book the exchange holds. Every venue numbers its updates so
// a client can prove it missed nothing, and every venue numbers them
// differently, so the sequencing rule is an interface and the book itself does
// not know which venue it belongs to.
//
// The bias throughout is to resync rather than continue. A book with a hole in
// it looks completely normal, prices in order, sizes plausible, and the
// terminal will happily draw a ladder and simulate fills against liquidity that
// is not there.
package book

import (
	"sort"

	"github.com/efebzkurt/awansi/internal/domain"
)

// Decision is what a Sequencer says to do with a delta.
type Decision int

const (
	// Apply: this delta continues the book.
	Apply Decision = iota
	// Skip: this delta predates the snapshot and is already reflected.
	Skip
	// Buffer: no snapshot yet; hold the delta until one arrives.
	Buffer
	// Resync: the chain is broken. Throw the book away and refetch.
	Resync
)

func (d Decision) String() string {
	switch d {
	case Apply:
		return "apply"
	case Skip:
		return "skip"
	case Buffer:
		return "buffer"
	case Resync:
		return "resync"
	}
	return "?"
}

// Sequencer decides whether a delta continues the book. One per venue.
type Sequencer interface {
	// Reset is called when a snapshot is applied, with that snapshot's id.
	Reset(snapshotID int64)
	// Decide is called for each delta, in arrival order.
	Decide(d domain.BookDelta) Decision
	// Synced reports whether a snapshot has been accepted.
	Synced() bool
}

// Book is one side-pair of price levels.
//
// Levels are held in maps rather than sorted slices because updates are
// scattered across the book and arrive at 10 Hz, while reads are a top-N ladder
// at screen refresh. Sorting on read costs less than keeping two slices ordered
// under every delta.
type Book struct {
	Symbol domain.Symbol

	bids map[float64]float64
	asks map[float64]float64

	// bands are rounded books held beside the exact one, by the width they
	// were rounded to. See domain.BookDelta.Band.
	// Clear leaves them: it is how a whole exact book replaces the last one,
	// and the rounded books arrive on their own subscriptions.
	bands map[float64]band
}

func NewBook(sym domain.Symbol) *Book {
	return &Book{
		Symbol: sym,
		bids:   make(map[float64]float64, 512),
		asks:   make(map[float64]float64, 512),
	}
}

func (b *Book) Clear() {
	clear(b.bids)
	clear(b.asks)
}

func (b *Book) apply(d domain.BookDelta) {
	if d.Top {
		// Everything at or inside the frame's deepest level is restated by
		// the frame, so whatever the book holds there and the frame does not
		// list is gone. A level past it is the deeper frame's to answer for.
		if n := len(d.Bids); n > 0 {
			deepest := d.Bids[n-1].Price
			for p := range b.bids {
				if p >= deepest {
					delete(b.bids, p)
				}
			}
		}
		if n := len(d.Asks); n > 0 {
			deepest := d.Asks[n-1].Price
			for p := range b.asks {
				if p <= deepest {
					delete(b.asks, p)
				}
			}
		}
	}
	applyLevels(b.bids, d.Bids)
	applyLevels(b.asks, d.Asks)
}

func applyLevels(side map[float64]float64, levels []domain.Level) {
	for _, l := range levels {
		// Size zero is a deletion. Every venue expresses removal this way, and
		// storing it as a level is how a ladder ends up showing liquidity that
		// was pulled.
		if l.Size == 0 {
			delete(side, l.Price)
			continue
		}
		side[l.Price] = l.Size
	}
}

// Depth returns the best n levels per side, bids descending and asks ascending.
func (b *Book) Depth(n int) (bids, asks []domain.Level) {
	if len(b.bands) > 0 {
		return b.banded(0, 0, n)
	}
	return topN(b.bids, 0, n, true), topN(b.asks, 0, n, false)
}

// DepthWithin returns the levels lying within `reach` of the touch, bids
// descending and asks ascending, and never more than n per side.
//
// A ladder is a grid of prices, so what it needs from the book is a span of
// price, and a count is not one. Measured on BTCUSDT: the best thousand
// levels reach about $145, because they are packed at the venue's tenth-of-a-
// dollar tick around the touch. Group those into hundreds and the ladder asks
// for $1,400 either side, gets $145 of it, and draws twenty-six empty rows
// under two full ones. Nothing was missing from the book; the book was cut to
// a length rather than to a distance.
//
// n stays as the ceiling. A book that has been running for hours holds every
// level the diff stream has ever touched, and a coarse grouping would otherwise
// walk all of them on every frame.
func (b *Book) DepthWithin(reach float64, n int) (bids, asks []domain.Level) {
	if reach <= 0 {
		return b.Depth(n)
	}
	bid, ask := b.Best()

	// A floor of zero when a side is empty, which excludes nothing: a side with
	// no best has no levels to filter either.
	var bidFloor, askCeil float64
	if bid.Price > 0 {
		bidFloor = bid.Price - reach
	}
	if ask.Price > 0 {
		askCeil = ask.Price + reach
	}
	if len(b.bands) > 0 {
		return b.banded(bidFloor, askCeil, n)
	}
	return topN(b.bids, bidFloor, n, true), topN(b.asks, askCeil, n, false)
}

// topN sorts one side and returns its best n levels.
//
// `limit` is the far edge of the price window: a floor for bids and a ceiling
// for asks, or zero for no window. Levels outside it are dropped before the
// sort rather than after, which is the point, the whole reason to bound by
// price is to avoid sorting a book whose far end nothing will draw.
func topN(side map[float64]float64, limit float64, n int, descending bool) []domain.Level {
	if len(side) == 0 || n <= 0 {
		return nil
	}
	out := make([]domain.Level, 0, min(len(side), n))
	for p, s := range side {
		if limit > 0 {
			if descending && p < limit {
				continue
			}
			if !descending && p > limit {
				continue
			}
		}
		out = append(out, domain.Level{Price: p, Size: s})
	}
	sort.Slice(out, func(i, j int) bool {
		if descending {
			return out[i].Price > out[j].Price
		}
		return out[i].Price < out[j].Price
	})
	if len(out) > n {
		out = out[:n]
	}
	return out
}

// Best returns the top of book. Zeroes mean that side is empty.
func (b *Book) Best() (bid, ask domain.Level) {

	for p, s := range b.bids {
		if bid.Price == 0 || p > bid.Price {
			bid = domain.Level{Price: p, Size: s}
		}
	}
	for p, s := range b.asks {
		if ask.Price == 0 || p < ask.Price {
			ask = domain.Level{Price: p, Size: s}
		}
	}
	return bid, ask
}

// Crossed reports whether the best bid is at or above the best ask.
//
// A real book is never crossed, so this is a self-check: it means a delta was
// applied wrongly, a side was swapped, or the book drifted. Worth surfacing
// rather than drawing, because a crossed ladder still looks like a ladder.
func (b *Book) Crossed() bool {
	bid, ask := b.Best()
	return bid.Price > 0 && ask.Price > 0 && bid.Price >= ask.Price
}
