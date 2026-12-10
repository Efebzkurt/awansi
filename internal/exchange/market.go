// Package exchange is the seam between the terminal and a venue: two
// interfaces, one for each half of what a venue is.
//
// Market is the public half, the listings, candles, books and trades every user
// shares. It keeps internal/feed from importing a venue package directly: the
// REST client, the websocket URL, the frame decoder and the book sequencer all
// come through here.
//
// Trader, in trader.go, is the signed half, built per user from their key. It
// keeps internal/account, internal/trading and internal/credentials from
// naming a venue's package.
//
// The interfaces live here and import nothing but domain types; each venue's
// package implements them, and internal/exchange/venues is the one place that
// builds them.
package exchange

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// Caps is the venue's capability rather than its implementation.
//
// Each of these is a measured finding, not a guess: re-measure with
// `awansictl probe streams` rather than trusting this comment.
type Caps struct {
	// BookSnapshotOverWS is true where the venue pushes a full book snapshot
	// down the socket on subscribe, and false where a REST snapshot is the only
	// way to start one.
	//
	// This is not a preference. Fetching a REST snapshot on a venue that pushes
	// its own installs a book whose sequence numbers have nothing to do with
	// the ones arriving on the socket, so every following delta reads as a gap
	// and the book resyncs forever without ever becoming ready.
	BookSnapshotOverWS bool

	// MaxKlines is the venue's per-request cap.
	MaxKlines int

	// DepthLimits are the snapshot sizes the venue accepts, if it is fussy.
	DepthLimits []int
}

// StreamSpec is one public websocket a feed holds open for one symbol.
//
// A slice of these rather than a single URL, so a venue that needs two
// connections for one symbol needs no special case in the feed.
type StreamSpec struct {
	// Name identifies the connection in logs: "hyperliquid/BTC".
	Name string
	URL  string

	// Subscribe is sent on every connect, including reconnects. Nil when the
	// venue names its streams in the URL path instead.
	Subscribe [][]byte

	// Keepalive is a frame to send periodically, as data rather than a setting
	// because each venue spells its own.
	Keepalive         []byte
	KeepaliveInterval time.Duration

	// Dial, when set, is how the connection is opened instead of a websocket
	// of its own. Hyperliquid sets it: its IP limit of ten sockets is spent by
	// the tenth chart otherwise, so its streams ride a connection the adapter
	// shares. See wsconn.Link.
	Dial wsconn.Dialer
}

// Market is one venue's public market data.
//
// Stateless past an instrument cache, and shared by every feed and every user:
// this is public data, and nothing per-account lives here.
// FundingHistorySource is a venue that serves its settled funding rates.
//
// Optional, and asked for by type assertion rather than added to Market, so an
// adapter does not have to invent a history to compile.
//
// Events are oldest first and lie within [startMS, endMS]. The history is
// contiguous from the oldest event returned to endMS: an adapter that stops
// paging early drops the oldest end, never a stretch in the middle, so a
// reader can trust every gap between two events it was given.
type FundingHistorySource interface {
	FundingHistory(ctx context.Context, sym domain.Symbol, startMS, endMS int64) ([]domain.FundingEvent, error)
}

// ReseedPacer is a venue whose candles cost enough that the feed's repair of
// its bars, every interval asked again every thirty seconds, is too much. It
// says how often it can afford instead. See feed.reseedPeriod.
type ReseedPacer interface {
	ReseedEvery() time.Duration
}

// FundingPages caps how far back a funding history is paged. Ten pages is
// years of eight-hour settlements on every venue here, far more than any
// chart loads.
const FundingPages = 10

type Market interface {
	Venue() domain.Venue
	Caps() Caps

	Klines(ctx context.Context, sym domain.Symbol, iv domain.Interval, limit int, startMS, endMS int64) ([]candles.Bar, error)
	DepthSnapshot(ctx context.Context, sym domain.Symbol, limit int) (book.Snapshot, error)
	Instruments(ctx context.Context) ([]domain.Instrument, error)
	Tickers(ctx context.Context) ([]domain.Ticker, error)
	ServerTimeMS(ctx context.Context) (int64, error)

	// Streams describes the sockets one symbol needs.
	//
	// Returns an error rather than an empty list for a symbol the venue does
	// not list, because "this market is not on this exchange" is a normal
	// answer that the UI should show rather than a hole to paper over.
	Streams(ctx context.Context, sym domain.Symbol) ([]StreamSpec, error)

	// Decode is pure: bytes in, one event out, no socket involved. That is what
	// lets the venue's frame handling be tested from captured bytes.
	Decode(raw []byte, nowMS int64) (domain.Event, error)

	// Sequencer returns a fresh book-sync rule for one symbol. Every venue
	// numbers its updates differently and each one gets its own implementation
	// of book.Sequencer.
	Sequencer() book.Sequencer

	// BoardStreams is the all-market price feed behind the watchlist, and a
	// control frame to add or remove symbols from it at runtime.
	BoardStreams() (StreamSpec, error)
	BoardSubscribe(syms []domain.Symbol, on bool, id int64) ([]byte, error)
}

// MarkBoard is the mark price on markets nobody is charting, and a control
// frame to add or remove them at runtime.
//
// Optional, the way FundingHistorySource is. What needs it is an open position on a
// market with no chart: its PnL is priced at the mark, a chart's feed is where
// the mark otherwise comes from, and without one the position moved only with
// the account poll. A venue that does not implement this leaves those
// positions to the poll.
type MarkBoard interface {
	MarkStreams() (StreamSpec, error)
	MarkSubscribe(syms []domain.Symbol, on bool, id int64) ([]byte, error)
}

// CandleStreamer is a market whose socket pushes the venue's own forming
// candles. Its feed takes those instead of refreshing its bars from REST on a
// timer, which on Hyperliquid cost the IP 20 weight per interval per coin.
type CandleStreamer interface {
	StreamsCandles() bool
}
