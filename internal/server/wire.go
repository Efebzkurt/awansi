package server

import (
	"github.com/efebzkurt/awansi/internal/candles"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
)

// wireOrder is an order as the browser sees it.
//
// Separate from domain.Order because it carries our row id as well as the
// venue's. The browser cancels by ours, the venue's is not known until the
// order has been acknowledged, and an order that cannot be cancelled during the
// second before that is a bad second to have.
type wireOrder struct {
	ID            string              `json:"id,omitempty"`
	VenueOrderID  string              `json:"venue_order_id,omitempty"`
	ClientOrderID string              `json:"coid,omitempty"`
	Venue         domain.Venue        `json:"venue"`
	Symbol        domain.Symbol       `json:"symbol"`
	Purpose       domain.OrderPurpose `json:"purpose,omitempty"`
	Side          domain.Side         `json:"side"`
	Type          domain.OrderType    `json:"type"`
	Price         float64             `json:"price,omitempty"`
	TriggerPrice  float64             `json:"trigger_price,omitempty"`
	Qty           float64             `json:"qty"`
	FilledQty     float64             `json:"filled_qty"`
	AvgPrice      float64             `json:"avg_price,omitempty"`
	ReduceOnly    bool                `json:"reduce_only,omitempty"`
	// Closes whatever is open when it triggers, so Qty is zero and means all of
	// it. The browser says Whole Position rather than printing the zero.
	ClosePosition bool               `json:"close_position,omitempty"`
	Status        domain.OrderStatus `json:"status"`
	RejectReason  string             `json:"reject_reason,omitempty"`
	// The bracket this order carries, where the venue attaches one to the entry
	// instead of resting it as separate orders. omitempty on purpose: a frame
	// that came off the private stream knows nothing about these, and a zero
	// there would erase what the ledger said when a tab merges the two.
	TakeProfit float64 `json:"tp,omitempty"`
	StopLoss   float64 `json:"sl,omitempty"`
	AtMS       int64   `json:"at_ms"`
}

func toWireOrder(o domain.Order) wireOrder {
	return wireOrder{
		VenueOrderID: o.VenueOrderID, ClientOrderID: o.ClientOrderID,
		Venue: o.Venue, Symbol: o.Symbol, Purpose: o.Purpose,
		Side: o.Side, Type: o.Type, Price: o.Price, TriggerPrice: o.TriggerPrice,
		Qty: o.Qty, FilledQty: o.FilledQty, AvgPrice: o.AvgPrice,
		ReduceOnly: o.ReduceOnly, ClosePosition: o.ClosePosition,
		Status: o.Status, RejectReason: o.RejectReason,
		AtMS: o.AtMS,
	}
}

// wireAuth tells a tab who it is connected as.
//
// Sent in the hello, and again when the answer changes mid-socket: the
// account's row gone from under a tab left open. The socket is not closed for
// it, since a dropped socket looks like a network fault and the tab would spin
// on its reconnect timer.
type wireAuth struct {
	Authed bool   `json:"authed"`
	Venue  string `json:"venue,omitempty"`
}

// authFrame is what a tab is told about who it is. One builder rather than
// three literals, so the sites that send it cannot drift apart.
func (s *Server) authFrame(u store.User) *wireAuth {
	out := &wireAuth{
		Authed: true,
		Venue:  liveSelection(u.SelectedVenue),
	}
	return out
}

// envelope is every message the server sends. One shape, discriminated by T,
// so the browser has a single parse point. Symbol and interval are always
// present on market data, because with several charts open the tab has to know
// which one a frame belongs to.
type envelope struct {
	T string `json:"t"`

	Error string `json:"error,omitempty"`

	Venue    domain.Venue    `json:"venue,omitempty"`
	Symbol   domain.Symbol   `json:"symbol,omitempty"`
	Interval domain.Interval `json:"interval,omitempty"`

	Bar *candles.Bar `json:"bar,omitempty"`
	// Bars is a range chart's history, on the snapshot only. See feed.Update.
	Bars []candles.Bar `json:"bars,omitempty"`
	// Lead is the session so far before the first of Bars. See feed.Update.
	Lead    *candles.SessionSums `json:"lead,omitempty"`
	Final   bool                 `json:"final,omitempty"`
	Quote   *domain.Quote        `json:"quote,omitempty"`
	Funding *domain.Funding      `json:"funding,omitempty"`
	Bids    []domain.Level       `json:"bids,omitempty"`
	Asks    []domain.Level       `json:"asks,omitempty"`

	Status  *feed.Status `json:"status,omitempty"`
	Tickers []wireTicker `json:"tickers,omitempty"`
	// Marks is the mark on each position's market nobody is charting, newer
	// than the last this tab was sent. See feed.NewMarkBoard.
	Marks []domain.Funding `json:"marks,omitempty"`
	// Trades is the prints on the trades widget's market this tab has not
	// been sent yet, oldest first. See session_tape.go.
	Trades []feed.TapePrint `json:"trades,omitempty"`

	// The account half. One envelope rather than a second message type, so the
	// browser keeps a single parse point and a single switch.
	//
	// Everything here originates in something the exchange said. Nothing on
	// this side of the wire is inferred from the chart, which is the whole
	// point of the private stream existing.
	Order    *wireOrder           `json:"order,omitempty"`
	Fill     *domain.Fill         `json:"fill,omitempty"`
	Position *domain.Position     `json:"position,omitempty"`
	Balance  *domain.VenueBalance `json:"balance,omitempty"`
	Account  *domain.StreamState  `json:"account,omitempty"`
	Auth     *wireAuth            `json:"auth,omitempty"`
	// Notice is the one exception to the rule above: something the daemon did
	// on the account's behalf, or could not do, that the person has to hear.
	Notice *domain.Notice `json:"notice,omitempty"`
	// Source is where the tab reads an account from the venue itself, on the
	// account_source frame. See domain.AccountSource.
	Source *domain.AccountSource `json:"source,omitempty"`

	// The build the daemon is running, on the hello frame only. It is the one
	// thing on this socket that is about the terminal rather than about a
	// market or an account.
	Version string `json:"version,omitempty"`
}

// wireTicker is one watchlist row, live.
//
// The same three fields the REST ticker endpoint answers with, so the panel
// reads one shape whichever way the numbers arrived, and nothing the panel does
// not draw.
type wireTicker struct {
	Symbol    domain.Symbol `json:"symbol"`
	Last      float64       `json:"last"`
	Change    float64       `json:"change"`
	ChangePct float64       `json:"change_pct"`
}

// updateEnvelope is where a feed update becomes a frame for the browser.
//
// Field by field rather than by embedding, so that what crosses the wire is a
// decision rather than a consequence of a struct's shape. The cost of that is
// this function: a field added to feed.Update and not added here is a field the
// browser never sees, and nothing fails, the frame simply arrives without it.
// That is exactly how the funding rate went missing after every layer under it
// was carrying it correctly.
func updateEnvelope(u feed.Update) envelope {
	return envelope{
		T: u.Kind, Venue: u.Venue, Symbol: u.Symbol, Interval: u.Interval,
		Bar: u.Bar, Bars: u.Bars, Lead: u.Lead, Final: u.Final, Quote: u.Quote, Funding: u.Funding,
		Bids: u.Bids, Asks: u.Asks, Status: u.Status,
	}
}
