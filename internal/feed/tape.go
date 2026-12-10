package feed

import "github.com/efebzkurt/awansi/internal/domain"

// The tape: every print on a market the board holds, for the trades widget.
//
// The board already follows trades on each market somebody watches, for the
// last price, and threw the rest of each frame away. The tape keeps the last
// tapeKeep of them instead, so a widget reading a market costs no more than a
// watchlist row on it: one subscription shared by every tab, and none at all
// when the market is already on somebody's list.
//
// Each print is numbered as it lands, across the whole board, so a tab can ask
// for what it has not been sent yet by the last number it was sent. A number
// rather than a time because a block prints several trades in one millisecond.

// tapeKeep is how many prints are kept per market: the widget's whole list,
// so a market picked again shows its recent trades at once rather than an
// empty list that fills one print at a time.
const tapeKeep = 200

// TapePrint is one trade on the tape.
type TapePrint struct {
	Seq   int64   `json:"seq"`
	Price float64 `json:"price"`
	Qty   float64 `json:"qty"`
	// Side is the aggressor's: "buy" lifted the ask, "sell" hit the bid.
	Side string `json:"side"`
	AtMS int64  `json:"at_ms"`

	// id is the venue's own, for telling a print sent twice from two prints.
	id int64
}

// noteTape puts a frame's prints on the tape of each market a tab holds.
//
// A resubscribe opens with a snapshot of prints the board may already have,
// and a reconnect can deliver one that is older than what is held. Neither is
// a new trade: a print older than the newest on file is left off, and one
// stamped the same millisecond is checked against the venue's id.
func (b *Board) noteTape(trades []domain.Trade, atMS int64) {
	if len(trades) == 0 {
		return
	}
	b.mu.Lock()
	defer b.mu.Unlock()
	for i := range trades {
		tr := &trades[i]
		if tr.Symbol == "" || tr.Price <= 0 || tr.Qty <= 0 || b.refs[tr.Symbol] <= 0 {
			continue
		}
		at := tr.AtMS
		if at == 0 {
			at = atMS
		}
		held := b.tape[tr.Symbol]
		if n := len(held); n > 0 {
			newest := held[n-1].AtMS
			if at < newest || (at == newest && seenAt(held, at, tr.ID)) {
				continue
			}
		}
		side := "buy"
		if tr.BuyerMaker {
			side = "sell"
		}
		b.tapeSeq++
		held = append(held, TapePrint{
			Seq: b.tapeSeq, Price: tr.Price, Qty: tr.Qty, Side: side, AtMS: at, id: tr.ID,
		})
		if len(held) > tapeKeep {
			// Copied down rather than resliced, so the array under it does
			// not grow for as long as the market is held.
			held = append(held[:0], held[len(held)-tapeKeep:]...)
		}
		b.tape[tr.Symbol] = held
	}
}

// seenAt is whether a print with this id is already on the tape at this time.
// Without an id there is nothing to tell two prints apart by, so it is new.
func seenAt(held []TapePrint, at, id int64) bool {
	if id == 0 {
		return false
	}
	for i := len(held) - 1; i >= 0 && held[i].AtMS == at; i-- {
		if held[i].id == id {
			return true
		}
	}
	return false
}

// TapeSince is the prints on one market numbered after `after`, oldest first.
// Zero asks for everything held.
func (b *Board) TapeSince(sym domain.Symbol, after int64) []TapePrint {
	b.mu.RLock()
	defer b.mu.RUnlock()
	held := b.tape[sym]
	i := len(held)
	for i > 0 && held[i-1].Seq > after {
		i--
	}
	if i == len(held) {
		return nil
	}
	return append([]TapePrint(nil), held[i:]...)
}
