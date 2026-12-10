package feed

import (
	"context"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func prints(trs ...domain.Trade) domain.Event {
	return domain.Event{Kind: domain.EventTrade, Trades: trs}
}

func tr(sym domain.Symbol, px float64, ms, id int64, sold bool) domain.Trade {
	return domain.Trade{Symbol: sym, Price: px, Qty: 1, AtMS: ms, ID: id, BuyerMaker: sold}
}

// Every print in a frame goes on the tape, oldest first, numbered in the order
// it landed, with the aggressor's side.
func TestTapeKeepsEveryPrintInAFrame(t *testing.T) {
	b := NewBoard(events(domain.Hyperliquid, prints(
		tr("ETHUSDC", 3000, 10, 1, false),
		tr("ETHUSDC", 2999, 10, 2, true),
		tr("ETHUSDC", 2998, 11, 3, true),
	)), quiet())
	release := b.Watch(context.Background(), []domain.Symbol{"ETHUSDC"})
	defer release()
	b.onMessage([]byte("{}"), 20)

	got := b.TapeSince("ETHUSDC", 0)
	if len(got) != 3 {
		t.Fatalf("%d prints on the tape, want the frame's 3: %+v", len(got), got)
	}
	if got[0].Price != 3000 || got[2].Price != 2998 {
		t.Errorf("tape %+v, want oldest first", got)
	}
	if got[0].Side != "buy" || got[1].Side != "sell" {
		t.Errorf("sides %q %q, want buy then sell: a seller resting is a buyer lifting", got[0].Side, got[1].Side)
	}
	if !(got[0].Seq < got[1].Seq && got[1].Seq < got[2].Seq) {
		t.Errorf("numbers %d %d %d, want them rising", got[0].Seq, got[1].Seq, got[2].Seq)
	}
	// The last price still comes from the last print.
	if p, ok := b.LastPrint("ETHUSDC"); !ok || p.Price != 2998 {
		t.Errorf("last print %+v, want 2998", p)
	}
}

// A tab asks for what it has not had by the last number it was sent.
func TestTapeSinceIsWhatCameAfter(t *testing.T) {
	b := NewBoard(events(domain.Hyperliquid,
		prints(tr("ETHUSDC", 3000, 10, 1, false)),
		prints(tr("ETHUSDC", 3001, 11, 2, false), tr("ETHUSDC", 3002, 12, 3, false)),
	), quiet())
	release := b.Watch(context.Background(), []domain.Symbol{"ETHUSDC"})
	defer release()

	b.onMessage([]byte("{}"), 10)
	first := b.TapeSince("ETHUSDC", 0)
	if len(first) != 1 {
		t.Fatalf("first read %+v, want one print", first)
	}
	if again := b.TapeSince("ETHUSDC", first[0].Seq); len(again) != 0 {
		t.Fatalf("read again with nothing new: %+v, want none", again)
	}
	b.onMessage([]byte("{}"), 12)
	next := b.TapeSince("ETHUSDC", first[0].Seq)
	if len(next) != 2 || next[0].Price != 3001 || next[1].Price != 3002 {
		t.Errorf("after %d: %+v, want 3001 and 3002", first[0].Seq, next)
	}
}

// A resubscribe opens with prints the board already has. They are not new
// trades, and a tape that showed them twice would double the volume it shows.
func TestTapeDoesNotRepeatAPrintSentAgain(t *testing.T) {
	b := NewBoard(events(domain.Hyperliquid,
		prints(tr("ETHUSDC", 3000, 10, 1, false), tr("ETHUSDC", 3001, 10, 2, false)),
		// The snapshot after a reconnect: one older, both of the above, one new.
		prints(
			tr("ETHUSDC", 2990, 9, 9, false),
			tr("ETHUSDC", 3000, 10, 1, false),
			tr("ETHUSDC", 3001, 10, 2, false),
			tr("ETHUSDC", 3005, 10, 4, false),
		),
	), quiet())
	release := b.Watch(context.Background(), []domain.Symbol{"ETHUSDC"})
	defer release()
	b.onMessage([]byte("{}"), 10)
	b.onMessage([]byte("{}"), 11)

	got := b.TapeSince("ETHUSDC", 0)
	if len(got) != 3 {
		t.Fatalf("%d prints, want 3 (two, then the one new one): %+v", len(got), got)
	}
	if got[2].Price != 3005 {
		t.Errorf("newest %v, want the new print at 3005", got[2].Price)
	}
}

// The tape is the widget's list and no longer: the oldest goes as a new one
// comes.
func TestTapeIsCapped(t *testing.T) {
	trs := make([]domain.Trade, 0, tapeKeep+50)
	for i := 0; i < tapeKeep+50; i++ {
		trs = append(trs, tr("ETHUSDC", float64(1000+i), int64(i+1), int64(i+1), false))
	}
	b := NewBoard(events(domain.Hyperliquid, prints(trs...)), quiet())
	release := b.Watch(context.Background(), []domain.Symbol{"ETHUSDC"})
	defer release()
	b.onMessage([]byte("{}"), 1)

	got := b.TapeSince("ETHUSDC", 0)
	if len(got) != tapeKeep {
		t.Fatalf("%d prints kept, want %d", len(got), tapeKeep)
	}
	if got[0].Price != 1050 || got[len(got)-1].Price != float64(1000+tapeKeep+49) {
		t.Errorf("kept %v to %v, want the newest %d", got[0].Price, got[len(got)-1].Price, tapeKeep)
	}
}

// Nobody holds the market, so nothing is kept for it; and the tape goes with
// the last hold, so a market picked an hour later does not open on an hour-old
// list.
func TestTapeIsOnlyForAHeldMarket(t *testing.T) {
	b := NewBoard(events(domain.Hyperliquid,
		prints(tr("BTCUSDC", 90000, 10, 1, false), tr("ETHUSDC", 3000, 10, 2, false)),
	), quiet())
	release := b.Watch(context.Background(), []domain.Symbol{"ETHUSDC"})
	b.onMessage([]byte("{}"), 10)

	if got := b.TapeSince("BTCUSDC", 0); len(got) != 0 {
		t.Errorf("tape on BTCUSDC that nobody holds: %+v", got)
	}
	if got := b.TapeSince("ETHUSDC", 0); len(got) != 1 {
		t.Fatalf("tape on ETHUSDC %+v, want its print", got)
	}
	release()
	if got := b.TapeSince("ETHUSDC", 0); len(got) != 0 {
		t.Errorf("tape %+v after the last hold went, want none", got)
	}
}
