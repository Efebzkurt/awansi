// One decoded frame, and where each part of it goes.
//
// The adapter owns the bytes and the envelope; everything here is
// venue-independent and runs on the socket goroutine. Split out of feed.go
// because it is the seam between the per-venue half of this system and the half
// that is the same everywhere, and it reads better as one page than as eighty
// lines in the middle of a thousand.

package feed

import (
	"github.com/efebzkurt/awansi/internal/domain"
)

// markEveryMS is the least time between two funding updates sent for a new mark
// alone. A new rate or funding time is sent at once.
//
// Under a second rather than exactly one. A mark sent once a second can land a
// few milliseconds early on the socket, and was skipped at 1000, which halved
// the rate to one every two seconds.
const markEveryMS = 900

func (f *Feed) onMessage(raw []byte, atMS int64) {
	// The adapter owns the envelope as well as the payload.
	ev, err := f.cfg.Market.Decode(raw, atMS)
	if err != nil {
		return
	}

	// Funding is read off whatever frame carried it, rather than only off a
	// frame that was nothing else. A venue can send the rate on the same channel
	// as the touch and often on the same object, so a switch on the kind alone
	// would throw away the one frame, the subscription's opening snapshot, that
	// was certain to have it.
	if ev.Funding != nil {
		f.mu.Lock()
		// Each field kept where the frame does not carry it.
		//
		// These can arrive on a delta channel: the funding fields on the
		// subscription's opening snapshot and then, on later frames, whichever
		// of them moved. Overwriting the whole record from a partial frame
		// makes the countdown disappear: the rate comes again on a frame with
		// no time on it, and the time becomes zero. A missing field means "unchanged", never "gone".
		merged := f.funding
		merged.Symbol = ev.Funding.Symbol
		merged.AtMS = ev.Funding.AtMS
		if ev.Funding.Rate != 0 {
			merged.Rate = ev.Funding.Rate
		}
		if ev.Funding.NextMS > 0 {
			merged.NextMS = ev.Funding.NextMS
		}
		if ev.Funding.Mark > 0 {
			merged.Mark = ev.Funding.Mark
		}
		if ev.Funding.IntervalH > 0 {
			merged.IntervalH = ev.Funding.IntervalH
		}
		if ev.Funding.OpenInterest > 0 {
			merged.OpenInterest = ev.Funding.OpenInterest
		}
		if ev.Funding.Oracle > 0 {
			merged.Oracle = ev.Funding.Oracle
		}
		if ev.Funding.DayVolume > 0 {
			merged.DayVolume = ev.Funding.DayVolume
		}
		if ev.Funding.PrevDay > 0 {
			merged.PrevDay = ev.Funding.PrevDay
		}
		// A repeat is not worth a frame: this can ride along on every ticker
		// update, several times a second, and the browser has it.
		changed := merged.Rate != f.funding.Rate || merged.NextMS != f.funding.NextMS
		// The mark is worth one, because it is what an open position's PnL is
		// priced at, and the account stream only says so when the position
		// itself changes. At most once a second.
		if !changed && merged.Mark != f.funding.Mark && atMS-f.markSentMS >= markEveryMS {
			changed = true
		}
		if changed {
			f.markSentMS = atMS
		}
		f.funding = merged
		fr := merged
		f.mu.Unlock()
		if changed {
			f.publish(Update{Kind: "funding", Funding: &fr})
		}
	}

	switch ev.Kind {
	case domain.EventTrade:
		// A frame can carry several prints. Every live one of them is folded,
		// in order; what the venue replays on subscribe is not. See replayed.
		for i := range ev.Trades {
			tr := &ev.Trades[i]
			if f.replayed(tr.AtMS) {
				continue
			}
			f.noteClock(atMS, tr.AtMS)
			f.foldTrade(tr)
		}

	case domain.EventCandle:
		if ev.Candle != nil {
			f.foldCandle(*ev.Candle)
		}

	case domain.EventQuote:
		f.noteClock(atMS, ev.Quote.AtMS)
		f.mu.Lock()
		f.quote = *ev.Quote
		q := f.quote
		f.mu.Unlock()
		f.publish(Update{Kind: "quote", Quote: &q})

	case domain.EventBookDelta:
		f.bk.Apply(*ev.Book)
		// Nothing goes out until the book is a book.
		//
		// A delta that arrives before the snapshot it belongs to is buffered
		// rather than applied, and one that arrives during a gap sends the
		// maintainer back for a fresh snapshot, so for as long as either is
		// true, the book here is empty or half a book. Publishing it anyway put
		// that on the screen: a ladder with sizes in it, then a ladder with
		// none, alternating for as long as the venue took to sync, which on a
		// symbol that has just been opened is seconds and on a fast one is
		// seconds of resyncs. Held back, the panel shows the wait it is
		// actually in, and the snapshot below is the first frame it draws.
		if !f.bk.Ready() {
			return
		}
		bids, asks := f.depth()
		f.publish(Update{Kind: "book", Bids: bids, Asks: asks})

	case domain.EventFunding:
		// Handled above, along with every other frame that carries a rate. The
		// case is here so a funding-only frame is not mistaken for one this
		// switch forgot.
		//
		// The clock is deliberately not noted from it either: noteClock
		// measures the venue's clock from frames describing something that just
		// happened, and a funding frame describes a charge hours from now.
	}
}
