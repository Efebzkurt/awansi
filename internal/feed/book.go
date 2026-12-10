package feed

import (
	"context"
	"errors"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

// bookReachTicks is how far either side of the touch the book is published, as
// a count of the instrument's own tick.
//
// A tick rather than a fixed price because the terminal's grouping steps are
// themselves multiples of the tick: 1x, 10x, 100x, 1000x and 10,000x. The
// ladder draws fourteen bands either side of the touch, so the widest span it
// can ask for is 140,000 ticks, $14,000 on BTCUSDT, $14 on a coin quoting in
// ten-thousandths. Two hundred thousand covers that with room for the anchor to
// sit off-centre, which it does by design for as long as price is walking.
//
// What this cannot do is invent book. A reach is a permission to publish levels
// that far out, not a promise that the venue sent any: Hyperliquid's book is
// twenty levels a side. At the coarsest grouping most bands are therefore
// empty, and empty is the honest
// answer, there is nothing resting there that this exchange has told us
// about, and a ladder that filled those rows would be making it up.
const bookReachTicks = 200_000

// depth is the book as it goes on the wire: a span of price either side of the
// touch, capped at BookDepth levels a side.
func (f *Feed) depth() (bids, asks []domain.Level) {
	f.mu.RLock()
	reach := f.bookReach
	f.mu.RUnlock()
	return f.bk.DepthWithin(reach, f.cfg.BookDepth)
}

// resyncBook installs a fresh book from REST.
//
// Skipped entirely on venues that push their own snapshot down the socket.
// Fetching one there is not merely redundant, it is harmful: the REST book
// carries sequence numbers unrelated to the ones arriving on the stream, so
// every delta after it reads as a gap and the book resyncs forever without ever
// becoming ready.
func (f *Feed) resyncBook(ctx context.Context) {
	if f.cfg.Market.Caps().BookSnapshotOverWS {
		return
	}

	// The book asks for a snapshot every 250ms until it has one, which is the
	// right cadence for a request that failed on its own and the wrong one for a
	// venue that has said stop: it turned a ten-minute rate limit into four log
	// lines a second and a request the venue had already refused.
	f.mu.RLock()
	after := f.bookAfter
	f.mu.RUnlock()
	if time.Now().Before(after) {
		return
	}

	snap, err := f.cfg.Market.DepthSnapshot(ctx, f.cfg.Symbol, 1000)
	if err != nil {
		var limited *exchange.RateLimited
		if errors.As(err, &limited) {
			f.mu.Lock()
			first := f.bookAfter.Before(limited.Until)
			f.bookAfter = limited.Until
			f.mu.Unlock()
			if first {
				f.log.Warn("depth snapshot: the venue is rate limiting us; waiting it out",
					"until", limited.Until, "err", err)
			}
			return
		}
		f.log.Warn("depth snapshot failed", "err", err)
		return
	}
	f.bk.ApplySnapshot(snap)
	// The same gate the delta path uses: a snapshot that lands on a book still
	// waiting to be bridged does not make one, and half a book on screen is
	// worse than the wait it replaces.
	if !f.bk.Ready() {
		return
	}
	bids, asks := f.depth()
	f.publish(Update{Kind: "book", Bids: bids, Asks: asks})
}
