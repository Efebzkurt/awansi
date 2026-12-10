package account

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/google/uuid"
)

// The chart under a closed position: the candles around it, with every fill
// it took marked where it happened.
//
// Drawn once and kept. A position taken back to flat never changes, so the
// first look reads the candles from the venue and keeps them with the fills,
// and every look after that is one row from the database and nothing asked of
// the exchange. See migrations/0021_position_charts.sql.
//
// Kept on the first look rather than at the moment of closing because the
// chart runs a little past the close, so the move after it can be seen, and
// those candles do not exist yet when the position closes. Nothing is kept
// until the window's last candle has closed: a chart opened a minute after
// the close is drawn from the venue each time until it is whole, and kept
// from then on.

// PositionChart is what the chart under a position is drawn from.
type PositionChart struct {
	Symbol   domain.Symbol   `json:"symbol"`
	Side     string          `json:"side"`
	Interval domain.Interval `json:"interval"`
	StepMS   int64           `json:"step_ms"`
	// FromMS and ToMS are the open times of the first and last candle asked
	// for, OpenedMS and ClosedMS the position's own first and last fill.
	FromMS     int64         `json:"from_ms"`
	ToMS       int64         `json:"to_ms"`
	OpenedMS   int64         `json:"opened_ms"`
	ClosedMS   int64         `json:"closed_ms"`
	EntryPrice string        `json:"entry_price"`
	ClosePrice string        `json:"close_price"`
	Bars       []candles.Bar `json:"bars"`
	Fills      []ChartFill   `json:"fills"`
	// Kept says this answer came from the kept copy, without the venue.
	Kept bool `json:"kept"`
}

// ChartFill is one fill of the position, as the archive has it.
type ChartFill struct {
	AtMS  int64       `json:"at_ms"`
	Side  domain.Side `json:"side"`
	Price string      `json:"price"`
	Qty   string      `json:"qty"`
}

// KlineReader reads candles from the venue, oldest first, from startMS on.
type KlineReader func(ctx context.Context, sym domain.Symbol, iv domain.Interval, startMS int64, limit int) ([]candles.Bar, error)

// chartArchive is where the drawn charts are kept. The store has it.
type chartArchive interface {
	PositionChart(ctx context.Context, userID uuid.UUID, venue domain.Venue, positionID string) ([]byte, bool, error)
	SavePositionChart(ctx context.Context, userID uuid.UUID, venue domain.Venue, sym domain.Symbol, positionID string, chart []byte, savedMS int64) error
}

// ErrNoPosition is a chart asked for a position that is not on the list.
var ErrNoPosition = errors.New("account: no closed position with that id")

// The candle sizes a chart may be drawn in, smallest first. Each is one the
// venue serves; see intervalOf in the Hyperliquid adapter.
var chartIntervals = []domain.Interval{
	domain.I1m, domain.I3m, domain.I5m, domain.I15m, domain.I30m,
	domain.I1h, domain.I2h, domain.I4h, domain.I12h, domain.I1d, domain.I1w,
}

const (
	// chartHeldBars is the most candles the position itself may span. The
	// smallest size that keeps it to this is chosen, so a position held for
	// ten minutes is drawn in minutes and one held for a month in hours.
	chartHeldBars = 120
	// chartPadBars is the least room left either side of it, so the move
	// into the entry and out of the close can be seen. A quarter of the
	// position's own span when that is more.
	chartPadBars = 15
	// venueKeepsBars is how many candles of one size Hyperliquid still serves,
	// counted back from now, with a little room. A window further back than
	// that is drawn in a larger size, which the venue keeps for longer.
	venueKeepsBars = 4900
)

// chartWindow chooses the candle size and the window for a position held from
// opened to closed: the open times of the first and last candle, and whether
// the last of them has closed by now. False when no size the venue serves
// still reaches back that far.
func chartWindow(opened, closed, now int64) (iv domain.Interval, from, to int64, whole, ok bool) {
	for _, iv := range chartIntervals {
		step := iv.StepMS()
		held := (closed-opened)/step + 1
		if held > chartHeldBars {
			continue
		}
		pad := max(int64(chartPadBars), held/4) * step
		from = (opened - pad) / step * step
		to = (closed + pad) / step * step
		if from < now-venueKeepsBars*step {
			continue
		}
		whole = to+step <= now
		if last := now / step * step; to > last {
			to = last
		}
		return iv, from, to, whole, true
	}
	return "", 0, 0, false, false
}

// PositionChart is the chart for one closed position, by the closing fill's
// id: the kept copy when there is one, and otherwise drawn from the archive's
// fills and the venue's candles, and kept if it is whole.
func (a *Account) PositionChart(ctx context.Context, sym domain.Symbol, id string, read KlineReader) (PositionChart, error) {
	pa, ok := a.archive.(positionArchive)
	if !ok {
		return PositionChart{}, ErrNoHistory
	}
	ca, ok := a.archive.(chartArchive)
	if !ok {
		return PositionChart{}, ErrNoHistory
	}
	uid, v := a.key.UserID, a.key.Venue

	raw, found, err := ca.PositionChart(ctx, uid, v, id)
	if err != nil {
		return PositionChart{}, err
	}
	if found {
		var c PositionChart
		if err := json.Unmarshal(raw, &c); err == nil && c.Symbol == sym {
			c.Kept = true
			return c, nil
		}
	}

	now := time.Now().UnixMilli()
	trades, err := pa.PositionTrades(ctx, uid, v, now)
	if err != nil {
		return PositionChart{}, err
	}
	all, err := closedPositions(trades, nil)
	if err != nil {
		return PositionChart{}, err
	}
	var p domain.PositionRecord
	for _, r := range all {
		if r.ID == id && r.Symbol == sym {
			p = r
			break
		}
	}
	if p.ID == "" {
		return PositionChart{}, ErrNoPosition
	}

	c := PositionChart{
		Symbol: sym, Side: p.Side, OpenedMS: p.OpenedMS, ClosedMS: p.ClosedMS,
		EntryPrice: p.EntryPrice, ClosePrice: p.ClosePrice,
		Bars: []candles.Bar{}, Fills: []ChartFill{},
	}
	for _, t := range trades {
		if t.Symbol == sym && t.AtMS >= p.OpenedMS && t.AtMS <= p.ClosedMS {
			c.Fills = append(c.Fills, ChartFill{AtMS: t.AtMS, Side: t.Side, Price: t.Price, Qty: t.Qty})
		}
	}

	iv, from, to, whole, ok := chartWindow(p.OpenedMS, p.ClosedMS, now)
	if !ok {
		// Too far back for any size the venue still serves: the fills alone,
		// and the browser says why there are no candles.
		return c, nil
	}
	step := iv.StepMS()
	bars, err := read(ctx, sym, iv, from, int((to-from)/step)+1)
	if err != nil {
		return PositionChart{}, err
	}
	for _, b := range bars {
		if b.OpenMS >= from && b.OpenMS <= to {
			c.Bars = append(c.Bars, b)
		}
	}
	c.Interval, c.StepMS, c.FromMS, c.ToMS = iv, step, from, to

	if whole && len(c.Bars) > 0 {
		body, err := json.Marshal(c)
		if err == nil {
			err = ca.SavePositionChart(ctx, uid, v, sym, id, body, now)
		}
		// Not kept is not a failure of this answer: the chart is right, and
		// the next look draws it again.
		if err != nil && a.log != nil {
			a.log.Warn("position chart not kept", "user", uid, "venue", v, "position", id, "err", err)
		}
	}
	return c, nil
}
