package hyperliquid

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// frame is Hyperliquid's websocket envelope: a channel name and its data.
type frame struct {
	Channel string          `json:"channel"`
	Data    json.RawMessage `json:"data"`
}

type tradeRow struct {
	Coin string `json:"coin"`
	// Side is the aggressor: B a buyer lifting the ask, A a seller hitting
	// the bid. Checked against the touch on a capture, where every B printed
	// at the ask and every A at the bid.
	Side string `json:"side"`
	Px   string `json:"px"`
	Sz   string `json:"sz"`
	Time int64  `json:"time"`
	Hash string `json:"hash"`
	Tid  int64  `json:"tid"`
	// Users are the two addresses on the print, buyer first. Public on this
	// venue, and nothing here reads them.
	Users []string `json:"users"`
}

type bboData struct {
	Coin string `json:"coin"`
	Time int64  `json:"time"`
	// Bid then ask, either of which is null on a side with nothing resting.
	Bbo [2]*level `json:"bbo"`
}

type assetCtxData struct {
	Coin string   `json:"coin"`
	Ctx  assetCtx `json:"ctx"`
}

// ErrRefused is a subscription or request the venue answered with an error
// frame. Its text is the venue's.
var ErrRefused = errors.New("hyperliquid refused")

// Decode turns one frame into an event. Pure: bytes in, event out, no socket.
func Decode(raw []byte, nowMS int64) (domain.Event, error) {
	var f frame
	if err := json.Unmarshal(raw, &f); err != nil {
		return domain.Event{}, err
	}

	switch f.Channel {
	case "subscriptionResponse", "pong", "post":
		return domain.Event{Kind: domain.EventAck}, nil

	case "error":
		// Returned rather than swallowed. A subscription Hyperliquid did not
		// accept is said here, and a decoder that called it an ack is how a
		// ladder stays empty with nothing in the log to say why.
		var msg string
		_ = json.Unmarshal(f.Data, &msg)
		return domain.Event{}, fmt.Errorf("%w: %s", ErrRefused, msg)

	case "trades":
		var rows []tradeRow
		if err := json.Unmarshal(f.Data, &rows); err != nil || len(rows) == 0 {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		// Every row. Hyperliquid batches the prints of a block into one frame,
		// a little over three per frame on BTC when measured.
		out := make([]domain.Trade, 0, len(rows))
		for _, r := range rows {
			at := r.Time
			if at == 0 {
				at = nowMS
			}
			out = append(out, domain.Trade{
				Symbol: SymbolOf(r.Coin),
				Price:  parseF(r.Px), Qty: parseF(r.Sz), AtMS: at,
				// The resting side was the buyer exactly when the aggressor
				// sold.
				BuyerMaker: r.Side == "A",
				ID:         r.Tid,
			})
		}
		return domain.Event{Kind: domain.EventTrade, Trades: out}, nil

	case "l2Book":
		var d bookData
		if err := json.Unmarshal(f.Data, &d); err != nil || d.Coin == "" {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		at := d.Time
		if at == 0 {
			at = nowMS
		}
		// Two subscriptions feed one book, and the frames do not say which
		// they came from: the fast one sends the nearest five levels a side
		// twice a second, the other the nearest twenty every few seconds.
		// Five on both sides is the fast frame, and it restates only the top.
		// Anything else is a whole book.
		//
		// The one case this reads wrongly is a market with exactly five levels
		// on each side, where both subscriptions send the same five. Taken as
		// a top, a level that has since gone from past the fifth would stay
		// until the book grows past five again, on a market with almost
		// nothing resting.
		bids, asks := levels(d.Levels[0]), levels(d.Levels[1])
		if d.Spread != nil {
			w := bandOf(bids, asks)
			if w == 0 {
				return domain.Event{Kind: domain.EventUnknown}, nil
			}
			return domain.Event{Kind: domain.EventBookDelta, Book: &domain.BookDelta{
				Symbol: SymbolOf(d.Coin), Band: w,
				Bids: bids, Asks: asks, Seq: d.Time, AtMS: at,
			}}, nil
		}
		top := len(bids) == FastLevels && len(asks) == FastLevels
		return domain.Event{Kind: domain.EventBookDelta, Book: &domain.BookDelta{
			Symbol: SymbolOf(d.Coin), Snapshot: !top, Top: top,
			Bids: bids, Asks: asks,
			Seq: d.Time, AtMS: at,
		}}, nil

	case "bbo":
		var d bboData
		if err := json.Unmarshal(f.Data, &d); err != nil || d.Coin == "" {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		// A side with nothing on it is not a price of zero. Drawing one would
		// put a spread from nothing to the ask on screen.
		bid, ask := d.Bbo[0], d.Bbo[1]
		if bid == nil || ask == nil {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		at := d.Time
		if at == 0 {
			at = nowMS
		}
		return domain.Event{Kind: domain.EventQuote, Quote: &domain.Quote{
			Symbol: SymbolOf(d.Coin),
			Bid:    parseF(bid.Px), BidQty: parseF(bid.Sz),
			Ask: parseF(ask.Px), AskQty: parseF(ask.Sz),
			AtMS: at,
		}}, nil

	case "candle":
		var r candleRow
		if err := json.Unmarshal(f.Data, &r); err != nil || r.Open <= 0 {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		iv, ok := intervalNamed[r.Iv]
		if !ok {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		// Read as a candleSnapshot row is, so the socket and REST agree.
		b := barOf(r)
		return domain.Event{Kind: domain.EventCandle, Candle: &domain.Candle{
			Interval: iv, OpenMS: b.OpenMS, Open: b.Open, High: b.High, Low: b.Low,
			Close: b.Close, Volume: b.Volume, QuoteVolume: b.QuoteVolume, Trades: b.Trades,
		}}, nil

	case "activeAssetCtx":
		var d assetCtxData
		if err := json.Unmarshal(f.Data, &d); err != nil || d.Coin == "" {
			return domain.Event{Kind: domain.EventUnknown}, nil
		}
		return domain.Event{Kind: domain.EventFunding, Funding: fundingOf(d, nowMS)}, nil
	}

	return domain.Event{Kind: domain.EventUnknown}, nil
}

// roundings are the significant figures the rounded books are asked for in.
var roundings = []int{4, 3, 2}

// bandOf is the width of the bands a rounded book was cut into.
//
// The frame does not say, and all three arrive on the same channel for the same
// coin, so it is read off the prices. The width is the frame's and not each
// price's: n figures of the touch's order of magnitude, kept the whole way
// out, so BTC's two-figure book is in thousands on both sides of 100,000. Every
// price sits on that grid, and the coarsest rounding that fits them all is the
// answer. A book fits a coarser rounding than it was asked for only if every
// level it holds is on the coarser grid, and then the two say the same thing.
// Zero is a frame that fits none.
func bandOf(bids, asks []domain.Level) float64 {
	var ref float64
	switch {
	case len(bids) > 0:
		ref = bids[0].Price
	case len(asks) > 0:
		ref = asks[0].Price
	}
	if ref <= 0 {
		return 0
	}
	mag := math.Floor(math.Log10(ref) + 1e-9)
	for i := len(roundings) - 1; i >= 0; i-- {
		w := math.Pow(10, mag-float64(roundings[i])+1)
		if onGrid(bids, w) && onGrid(asks, w) {
			return w
		}
	}
	return 0
}

func onGrid(ls []domain.Level, w float64) bool {
	for _, l := range ls {
		if q := l.Price / w; math.Abs(q-math.Round(q)) > 1e-6 {
			return false
		}
	}
	return true
}

// fundingOf reads what holding the perpetual costs off an asset context.
//
// Hourly. Hyperliquid charges funding at the top of every hour, and the rate it
// reports is the rate for that hour, an eighth of what the same premium costs
// on a venue that settles every eight. IntervalH says so, so the readout can
// put the two side by side without one looking eight times cheaper.
func fundingOf(d assetCtxData, nowMS int64) *domain.Funding {
	return &domain.Funding{
		Symbol:    SymbolOf(d.Coin),
		Rate:      parseF(d.Ctx.Funding),
		NextMS:    nextHour(nowMS),
		IntervalH: 1,
		Mark:      parseF(d.Ctx.MarkPx),

		OpenInterest: parseF(d.Ctx.OpenInterest),
		Oracle:       parseF(d.Ctx.OraclePx),
		DayVolume:    parseF(d.Ctx.DayNtlVlm),
		PrevDay:      parseF(d.Ctx.PrevDayPx),

		AtMS: nowMS,
	}
}

// nextHour is the next funding time after atMS: the top of the following hour.
func nextHour(atMS int64) int64 {
	h := time.Hour.Milliseconds()
	return (atMS/h + 1) * h
}

func (m *Market) Decode(raw []byte, nowMS int64) (domain.Event, error) {
	return Decode(raw, nowMS)
}
