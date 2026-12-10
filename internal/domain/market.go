package domain

// Trade is one execution printed on the public tape.
type Trade struct {
	Symbol Symbol  `json:"symbol"`
	Price  float64 `json:"price"`
	Qty    float64 `json:"qty"`
	AtMS   int64   `json:"at_ms"`

	// BuyerMaker is true when the resting side was the buyer, i.e. the
	// aggressor sold. Venues express this differently and every one of them
	// documents it confusingly; normalise once, here.
	BuyerMaker bool `json:"buyer_maker"`

	// ID is the venue's own number for the print, zero where it gives none.
	// It is how a print sent twice, once live and again in the snapshot a
	// resubscribe opens with, is told apart from two prints at one price.
	ID int64 `json:"id,omitempty"`
}

// Quote is the top of book.
type Quote struct {
	Symbol Symbol  `json:"symbol"`
	Bid    float64 `json:"bid"`
	BidQty float64 `json:"bid_qty"`
	Ask    float64 `json:"ask"`
	AskQty float64 `json:"ask_qty"`
	AtMS   int64   `json:"at_ms"`
}

func (q Quote) Mid() float64 {
	if q.Bid > 0 && q.Ask > 0 {
		return (q.Bid + q.Ask) / 2
	}
	return 0
}

func (q Quote) Spread() float64 {
	if q.Bid > 0 && q.Ask > 0 {
		return q.Ask - q.Bid
	}
	return 0
}

// Funding is what a perpetual costs to hold, and when it is next charged.
//
// The rate is per interval and signed the same way on every venue: positive
// means longs pay shorts, negative the other way round. It is not annualised,
// annualising it needs the interval, which is why the interval is carried here
// rather than assumed. Hyperliquid settles every hour, and NextMS comes from the
// venue rather than from a schedule of ours.
//
// Mark rides along because two of the three venues publish it on the same frame
// and the terminal otherwise learns the mark only from a position, which is
// to say, only when there is one.
type Funding struct {
	Symbol Symbol  `json:"symbol"`
	Rate   float64 `json:"rate"`
	NextMS int64   `json:"next_ms,omitempty"`
	// IntervalH is how many hours the rate covers. Zero where the venue does
	// not say, and a reader that annualises must treat zero as "cannot".
	IntervalH float64 `json:"interval_h,omitempty"`
	Mark      float64 `json:"mark,omitempty"`

	// What else the venue says about the market on the same frame, for the
	// funding widget. Zero where it does not say. OpenInterest is in the coin,
	// not in dollars; DayVolume is the last 24 hours' notional in the quote;
	// PrevDay is the price 24 hours ago, which the day's change is read from.
	OpenInterest float64 `json:"open_interest,omitempty"`
	Oracle       float64 `json:"oracle,omitempty"`
	DayVolume    float64 `json:"day_volume,omitempty"`
	PrevDay      float64 `json:"prev_day,omitempty"`

	AtMS int64 `json:"at_ms"`
}

// FundingEvent is one funding settlement: the rate the venue charged at AtMS.
//
// A settled rate, never a predicted one. The rate a venue quotes between
// settlements is its estimate of the next charge and changes until the moment
// it is applied; this is what was applied.
type FundingEvent struct {
	AtMS int64   `json:"t"`
	Rate float64 `json:"r"`
}

// Level is one price level. Size 0 means the level was removed, which is how
// every venue expresses a deletion, there is no separate delete message, and
// treating a zero as a real level is the classic way to end up with a book full
// of phantom liquidity.
type Level struct {
	Price float64 `json:"p"`
	Size  float64 `json:"s"`
}

// BookDelta is one orderbook update, snapshot or incremental.
//
// The sequence fields are what make a local book trustworthy, and they are the
// reason this type is not just two slices. Every venue numbers its updates so a
// client can prove it missed nothing; the numbering schemes differ, so all three
// are carried and each adapter fills what its venue provides:
//
//   - FirstID/FinalID and PrevFinalID, where an event's PrevFinalID must equal
//     the FinalID before it, which turns gap detection into an equality check.
//   - Seq, a single monotonic number per topic.
//   - Checksum, a CRC32 over the top of the book where there are no ids.
//
// Hyperliquid restates the whole book in every frame, so it fills none of them
// and every frame is a snapshot.
type BookDelta struct {
	Symbol   Symbol `json:"symbol"`
	Snapshot bool   `json:"snapshot"`
	// Top is a frame that restates the book from the touch out to its own
	// deepest level on each side, and says nothing about the levels past it.
	// Hyperliquid's fast book is five levels a side twice a second, beside a
	// twenty-level book every few seconds; applied as a top, the fast frames
	// keep the touch live without throwing away the depth behind it.
	Top bool `json:"top,omitempty"`

	// Band, when set, marks a whole book the venue rounded to bands of this
	// width: each level is everything resting in the band at its price, at or
	// above it for a bid and at or below it for an ask. Hyperliquid sends twenty
	// levels a side and no more, which at full precision is two dollars of ZEC,
	// so rounded books are what reach further out. They are held beside the
	// exact book rather than in it, and only drawn past where it ends.
	Band float64 `json:"band,omitempty"`

	Bids []Level `json:"bids"`
	Asks []Level `json:"asks"`

	FirstID     int64 `json:"first_id,omitempty"`
	FinalID     int64 `json:"final_id,omitempty"`
	PrevFinalID int64 `json:"prev_final_id,omitempty"`
	Seq         int64 `json:"seq,omitempty"`
	Checksum    int32 `json:"checksum,omitempty"`

	AtMS int64 `json:"at_ms"`
}

// EventKind tags what a decoded frame turned out to be.
type EventKind string

const (
	EventUnknown   EventKind = ""
	EventTrade     EventKind = "trade"
	EventQuote     EventKind = "quote"
	EventBookDelta EventKind = "book"
	EventCandle    EventKind = "candle"
	EventFunding   EventKind = "funding"
	EventAck       EventKind = "ack"
)

// Event is one decoded frame. Exactly one payload is populated, chosen by Kind;
// EventUnknown and EventAck carry none.
//
// A tagged struct rather than an interface because these cross a channel at
// several thousand a second and the allocation of boxing each one is the sort
// of cost that only shows up under load.
type Event struct {
	Kind EventKind

	// Trades is every print the frame carried, in the order the venue sent
	// them. A slice rather than a single pointer because a trades frame batches
	// several prints.
	//
	// This used to be one *Trade holding the last row, which was survivable
	// only because time candles get repaired, dropped prints understate the
	// forming bar's volume and the REST reseed puts it back within thirty
	// seconds. Tick bars have no such repair: the print count *is* the bar
	// boundary, so a decoder that keeps one row in three closes every bar
	// three times too late and nothing anywhere can notice. See
	// docs/findings/stream-delivery.md.
	Trades  []Trade
	Quote   *Quote
	Book    *BookDelta
	Funding *Funding
	Candle  *Candle
}

// Candle is a venue's own figures for one candle, pushed while it forms.
// Hyperliquid sends one on every trade, so the latest for a candle is its
// state, and the last before the next one opens is its final state.
type Candle struct {
	Interval    Interval
	OpenMS      int64
	Open        float64
	High        float64
	Low         float64
	Close       float64
	Volume      float64
	QuoteVolume float64
	Trades      int
}

// LastTrade is the most recent print in the frame, or nil when it carried none.
//
// For the callers that want a current price rather than a sequence of them,
// the board behind the watchlist is the only one, and named so that reaching
// for it is a decision rather than an accident.
func (e Event) LastTrade() *Trade {
	if len(e.Trades) == 0 {
		return nil
	}
	return &e.Trades[len(e.Trades)-1]
}
