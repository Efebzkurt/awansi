// Package hyperliquid reads Hyperliquid's perpetuals: unsigned info requests
// and pure frame decoders, with no socket of its own.
//
// Hyperliquid is an order book on its own chain, and three things follow from
// that which the other venues here do not share:
//
//   - Every market settles in USDC and is named by its coin alone, "BTC". This
//     package calls it BTCUSDC, see SymbolOf.
//   - There is no tick size. A price may have five significant figures, so the
//     step moves with the price, see TickFor.
//   - The limits are per IP and tight: ten websockets, thirty new ones a
//     minute, and 1200 request weight a minute for everybody on the box. Reads
//     go through Budget, and the sockets are shared, see docs/venue-risks.md.
//
// One more, found by probing rather than by reading: a subscription naming a
// coin Hyperliquid does not list is answered by closing the whole connection.
// Every coin is checked against the listing before it is put on a socket.
package hyperliquid

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/efebzkurt/awansi/internal/book"
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange"
)

const (
	// APIBase is the REST host. Reads are POST /info.
	APIBase = "https://api.hyperliquid.xyz"
	// WSURL carries every public and private channel.
	WSURL = "wss://api.hyperliquid.xyz/ws"
	// MaxKlines is how many candles one snapshot returns. Measured at 5156 for
	// a range asking for everything, which is also roughly all the venue keeps:
	// "only the most recent 5000 candles are available".
	MaxKlines = 5000
	// BookLevels is the depth of the full book, REST or socket.
	BookLevels = 20
	// FastLevels is the depth of the fast book: "5 levels if fast, 20 levels
	// if slow", in the venue's words.
	FastLevels = 5
	// keepaliveEvery is inside the minute after which the venue drops a quiet
	// connection.
	keepaliveEvery = 30 * time.Second
	// fundingPage is the most settlements one history call returns.
	fundingPage = 500
)

type Market struct {
	base string
	http *http.Client

	// mux is the one connection every stream of this venue rides. See Mux.
	mux *Mux

	loadMu   sync.Mutex // one universe read at a time
	mu       sync.Mutex
	loaded   map[domain.Symbol]market
	tickers  []domain.Ticker
	loadedAt time.Time

	// dexes is the last perpDexs answer, which places each builder exchange.
	dexes   []byte
	dexesAt time.Time
}

// shared is the one Market this process reads Hyperliquid through.
var (
	sharedOnce sync.Once
	shared     *Market
)

// Shared is the process-wide adapter. One, because both of the things it holds
// are per IP rather than per caller: the shared websocket, which the venue
// allows ten of, and the listing cache, whose read costs twenty of the IP's
// weight. The market data registry and the trading side ask the same one.
func Shared() *Market {
	sharedOnce.Do(func() { shared = NewMarket() })
	return shared
}

func NewMarket() *Market {
	return &Market{
		base: APIBase, http: &http.Client{Timeout: 20 * time.Second},
		mux: NewMux(WSURL, nil),
	}
}

func (m *Market) Venue() domain.Venue { return domain.Hyperliquid }

func (m *Market) Caps() exchange.Caps {
	return exchange.Caps{
		// Every book frame is the whole book. There are no deltas to sequence.
		BookSnapshotOverWS: true,
		MaxKlines:          MaxKlines,
		DepthLimits:        []int{BookLevels},
	}
}

// intervalOf is every timeframe both sides have. Hyperliquid has 8h where this
// project has 6h, so 6h is absent and asking for it is an error, the same as
// on the venues that lack 3m.
var intervalOf = map[domain.Interval]string{
	domain.I1m: "1m", domain.I3m: "3m", domain.I5m: "5m", domain.I15m: "15m",
	domain.I30m: "30m", domain.I1h: "1h", domain.I2h: "2h", domain.I4h: "4h",
	domain.I12h: "12h", domain.I1d: "1d", domain.I1w: "1w",
}

// intervalNamed is intervalOf the other way round, for reading a candle frame.
var intervalNamed = func() map[string]domain.Interval {
	out := make(map[string]domain.Interval, len(intervalOf))
	for iv, name := range intervalOf {
		out[name] = iv
	}
	return out
}()

type candleRow struct {
	Open   int64  `json:"t"`
	Close  int64  `json:"T"`
	Coin   string `json:"s"`
	Iv     string `json:"i"`
	O      string `json:"o"`
	C      string `json:"c"`
	H      string `json:"h"`
	L      string `json:"l"`
	V      string `json:"v"`
	Trades int    `json:"n"`
}

// StreamsCandles says the feed takes its candles from the socket. Each coin
// follows the venue's candle channel for every interval the feed folds, and a
// frame arrives on every trade with the venue's own figures, so the bars need
// no REST refresh. That refresh was 20 of the IP's 1200 a minute per interval
// per coin, and a range chart opened beside it waited seventy seconds.
func (m *Market) StreamsCandles() bool { return true }

// streamedIntervals is every interval the feed folds, see feed.New's default,
// and so every interval a coin's candle channel is followed for.
var streamedIntervals = []domain.Interval{
	domain.I1m, domain.I5m, domain.I15m, domain.I1h, domain.I4h, domain.I1d,
}

// Klines fetches candles in the venue's own order, oldest first.
//
// Hyperliquid wants a range rather than a count, so the count is turned into
// one: from startMS forward when it is given, otherwise back from endMS, or
// from now. The answer is then cut to the count, from the end that was asked
// about.
func (m *Market) Klines(ctx context.Context, sym domain.Symbol, iv domain.Interval, limit int, startMS, endMS int64) ([]candles.Bar, error) {
	name, ok := intervalOf[iv]
	if !ok {
		return nil, fmt.Errorf("hyperliquid: unsupported interval %q", iv)
	}
	mk, err := m.coin(ctx, sym)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > MaxKlines {
		limit = MaxKlines
	}
	step := iv.StepMS()
	span := int64(limit) * step
	from, to := startMS, endMS
	switch {
	case from > 0 && to <= 0:
		to = from + span - 1
	case from <= 0:
		if to <= 0 {
			to = time.Now().UnixMilli()
		}
		from = to - span + 1
	}
	if from < 0 {
		from = 0
	}

	var rows []candleRow
	req := map[string]any{"type": "candleSnapshot", "req": map[string]any{
		"coin": mk.coin, "interval": name, "startTime": from, "endTime": to,
	}}
	if err := m.post(ctx, weightInfo, req, &rows); err != nil {
		return nil, err
	}
	// Priced by the row: one more weight per sixty candles returned.
	Budget.Spend(float64(len(rows) / 60))

	out := make([]candles.Bar, 0, len(rows))
	for _, r := range rows {
		out = append(out, barOf(r))
	}
	sort.Slice(out, func(i, j int) bool { return out[i].OpenMS < out[j].OpenMS })
	if len(out) > limit {
		if startMS > 0 {
			out = out[:limit]
		} else {
			out = out[len(out)-limit:]
		}
	}
	return out, nil
}

// barOf converts one candle.
//
// Hyperliquid's candles carry base volume and nothing in quote, and this
// project's VWAP is quote over base. The quote volume is therefore estimated as
// base volume at the bar's typical price, high, low and close averaged. It is
// an estimate and it is only ever the seed: the bar forming now, and every bar
// after it, is folded from real prints with their real prices.
func barOf(r candleRow) candles.Bar {
	b := candles.Bar{
		OpenMS: r.Open,
		Open:   parseF(r.O), High: parseF(r.H), Low: parseF(r.L), Close: parseF(r.C),
		Volume: parseF(r.V), Trades: r.Trades,
	}
	b.QuoteVolume = b.Volume * (b.High + b.Low + b.Close) / 3
	return b
}

type level struct {
	Px string `json:"px"`
	Sz string `json:"sz"`
	N  int    `json:"n"`
}

type bookData struct {
	Coin   string     `json:"coin"`
	Time   int64      `json:"time"`
	Levels [2][]level `json:"levels"`
	// Spread is only on a book subscribed with nSigFigs, which is the one
	// thing in the frame that says it was rounded. See roundedTo.
	Spread *string `json:"spread"`
}

func (m *Market) DepthSnapshot(ctx context.Context, sym domain.Symbol, _ int) (book.Snapshot, error) {
	mk, err := m.coin(ctx, sym)
	if err != nil {
		return book.Snapshot{}, err
	}
	var d bookData
	if err := m.post(ctx, weightLight, map[string]string{"type": "l2Book", "coin": mk.coin}, &d); err != nil {
		return book.Snapshot{}, err
	}
	return book.Snapshot{
		Symbol: sym, ID: d.Time,
		Bids: levels(d.Levels[0]), Asks: levels(d.Levels[1]),
		AtMS: d.Time,
	}, nil
}

func (m *Market) Instruments(ctx context.Context) ([]domain.Instrument, error) {
	mk, _, err := m.universe(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]domain.Instrument, 0, len(mk))
	for _, v := range mk {
		out = append(out, v.inst)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Symbol < out[j].Symbol })
	return out, nil
}

func (m *Market) Tickers(ctx context.Context) ([]domain.Ticker, error) {
	_, tk, err := m.universe(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]domain.Ticker, len(tk))
	copy(out, tk)
	return out, nil
}

// LeverageTiers is every market's leverage ladder, from the public listing.
//
// Hyperliquid publishes its ladders without a signature, so the trading half
// asks here rather than of the account.
func (m *Market) LeverageTiers(ctx context.Context) (map[domain.Symbol][]domain.LeverageTier, error) {
	mk, _, err := m.universe(ctx)
	if err != nil {
		return nil, err
	}
	out := make(map[domain.Symbol][]domain.LeverageTier, len(mk))
	for s, v := range mk {
		if len(v.tiers) > 0 {
			out[s] = append([]domain.LeverageTier(nil), v.tiers...)
		}
	}
	return out, nil
}

// ServerTimeMS is the venue's clock, read off the cheapest request that carries
// it. Hyperliquid has no time endpoint; a book answer is stamped with the time
// it was cut, at a weight of two.
func (m *Market) ServerTimeMS(ctx context.Context) (int64, error) {
	var d bookData
	if err := m.post(ctx, weightLight, map[string]string{"type": "l2Book", "coin": "BTC"}, &d); err != nil {
		return 0, err
	}
	if d.Time <= 0 {
		return 0, fmt.Errorf("hyperliquid: the book carried no time")
	}
	return d.Time, nil
}

type fundingRow struct {
	Coin        string `json:"coin"`
	FundingRate string `json:"fundingRate"`
	Premium     string `json:"premium"`
	Time        int64  `json:"time"`
}

// FundingHistory pages fundingHistory forward to endMS.
//
// Hyperliquid settles every hour, so a page of five hundred is under three
// weeks and ten pages are about seven months. The venue pages forward from a
// start, so the start is pulled in to what ten pages can reach before the first
// call: what is given up when the range is too long is then its oldest end,
// which is what exchange.FundingHistorySource promises, rather than its newest.
func (m *Market) FundingHistory(ctx context.Context, sym domain.Symbol, startMS, endMS int64) ([]domain.FundingEvent, error) {
	mk, err := m.coin(ctx, sym)
	if err != nil {
		return nil, err
	}
	if endMS <= 0 {
		endMS = time.Now().UnixMilli()
	}
	// Ten pages hold this many hourly settlements counting both ends, so the
	// span is one hour short of the count. Reaching the whole count back was
	// one settlement too many, and the one that fell off was the newest.
	reach := int64(exchange.FundingPages*fundingPage-1) * time.Hour.Milliseconds()
	from := startMS
	if from < endMS-reach {
		from = endMS - reach
	}

	var out []domain.FundingEvent
	for page := 0; page < exchange.FundingPages && from <= endMS; page++ {
		var rows []fundingRow
		req := map[string]any{"type": "fundingHistory", "coin": mk.coin, "startTime": from, "endTime": endMS}
		if err := m.post(ctx, weightInfo, req, &rows); err != nil {
			return nil, err
		}
		Budget.Spend(float64(len(rows) / 20))
		for _, r := range rows {
			if r.Time < startMS || r.Time > endMS {
				continue
			}
			out = append(out, domain.FundingEvent{AtMS: r.Time, Rate: parseF(r.FundingRate)})
		}
		if len(rows) < fundingPage {
			break
		}
		from = rows[len(rows)-1].Time + 1
	}
	return out, nil
}

// subscribe is one subscription frame.
func subscribe(sub map[string]any, on bool) ([]byte, error) {
	method := "subscribe"
	if !on {
		method = "unsubscribe"
	}
	return json.Marshal(map[string]any{"method": method, "subscription": sub})
}

// marketSubs is everything one chart needs, for one coin.
//
// The book is asked for twice. The full twenty levels came about once every
// four seconds on BTC when measured, which on its own is a still photograph of
// a ladder. The fast book is five levels about twice a second. Together, see
// Decode, the top of the ladder moves and the depth behind it is never more
// than a few seconds old. The touch comes from bbo, several times a second, so
// the spread on screen waits for neither.
//
// And three more books, rounded. Twenty levels at full precision is about two
// dollars of ZEC either side, so a ladder grouped by ten dollars drew one row a
// side. Rounded to four, three and two significant figures the same twenty
// levels reach about ten, a hundred and a thousand times as far, and the book
// lays each one past where the finer one ends. See book.Book.banded.
func marketSubs(coin string) []map[string]any {
	subs := []map[string]any{
		{"type": "trades", "coin": coin},
		{"type": "l2Book", "coin": coin},
		{"type": "l2Book", "coin": coin, "fast": true},
	}
	for _, n := range roundings {
		subs = append(subs, map[string]any{"type": "l2Book", "coin": coin, "nSigFigs": n})
	}
	subs = append(subs, []map[string]any{
		{"type": "bbo", "coin": coin},
		{"type": "activeAssetCtx", "coin": coin},
	}...)
	for _, iv := range streamedIntervals {
		subs = append(subs, map[string]any{"type": "candle", "coin": coin, "interval": intervalOf[iv]})
	}
	return subs
}

func (m *Market) Streams(ctx context.Context, sym domain.Symbol) ([]exchange.StreamSpec, error) {
	mk, err := m.coin(ctx, sym)
	if err != nil {
		return nil, err
	}
	var frames [][]byte
	for _, s := range marketSubs(mk.coin) {
		f, err := subscribe(s, true)
		if err != nil {
			return nil, err
		}
		frames = append(frames, f)
	}
	return []exchange.StreamSpec{{
		Name: "hyperliquid/" + mk.coin, URL: WSURL, Subscribe: frames,
		Dial: m.mux.Dial,
	}}, nil
}

var pingFrame = []byte(`{"method":"ping"}`)

func (m *Market) Sequencer() book.Sequencer { return &book.SnapshotSequencer{} }

func (m *Market) BoardStreams() (exchange.StreamSpec, error) {
	return exchange.StreamSpec{
		Name: "hyperliquid/board", URL: WSURL,
		Dial: m.mux.Dial,
	}, nil
}

// BoardSubscribe follows trades per coin.
//
// allMids would be one subscription for every market, and it arrives about
// every five seconds, which on a watchlist is a price that visibly lags the
// chart beside it. Trades arrive as they happen.
//
// A symbol the venue does not list is left out rather than sent: one unknown
// coin closes the connection, and with it every other row on the board.
func (m *Market) BoardSubscribe(syms []domain.Symbol, on bool, _ int64) ([]byte, error) {
	return m.perCoin(syms, on, "trades")
}

func (m *Market) MarkStreams() (exchange.StreamSpec, error) {
	return exchange.StreamSpec{
		Name: "hyperliquid/marks", URL: WSURL,
		Dial: m.mux.Dial,
	}, nil
}

// MarkSubscribe follows the asset context, which carries the mark, per coin.
func (m *Market) MarkSubscribe(syms []domain.Symbol, on bool, _ int64) ([]byte, error) {
	return m.perCoin(syms, on, "activeAssetCtx")
}

// perCoin builds one control frame per listed symbol and joins them.
//
// Hyperliquid takes a single subscription per frame, unlike the venues that
// accept a list, so several are joined with newlines and the board sends each
// line as its own message.
func (m *Market) perCoin(syms []domain.Symbol, on bool, typ string) ([]byte, error) {
	if len(syms) == 0 {
		return nil, nil
	}
	mk, _, err := m.universe(context.Background())
	if err != nil {
		return nil, err
	}
	var parts []string
	for _, s := range syms {
		v, ok := mk[domain.Symbol(strings.ToUpper(string(s)))]
		if !ok {
			continue
		}
		f, err := subscribe(map[string]any{"type": typ, "coin": v.coin}, on)
		if err != nil {
			return nil, err
		}
		parts = append(parts, string(f))
	}
	if len(parts) == 0 {
		return nil, nil
	}
	return []byte(strings.Join(parts, "\n")), nil
}

func levels(rows []level) []domain.Level {
	out := make([]domain.Level, 0, len(rows))
	for _, r := range rows {
		out = append(out, domain.Level{Price: parseF(r.Px), Size: parseF(r.Sz)})
	}
	return out
}

// jsonRaw is a held piece of an answer, decoded when its shape is known.
type jsonRaw json.RawMessage

func (r *jsonRaw) UnmarshalJSON(b []byte) error {
	*r = append((*r)[:0], b...)
	return nil
}

func (r jsonRaw) decode(out any) error { return json.Unmarshal(r, out) }

var (
	_ exchange.Market               = (*Market)(nil)
	_ exchange.FundingHistorySource = (*Market)(nil)
	_ exchange.MarkBoard            = (*Market)(nil)
)
