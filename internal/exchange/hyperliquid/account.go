package hyperliquid

import (
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
)

// An account's own frames, which Hyperliquid publishes for any address that
// asks. The browser subscribes them and reads them with a port of this file,
// frontend/src/features/account/hyperliquid/decode.js, and a golden test holds
// the two to the same answers. This side reads the same shapes over REST.
//
//   - userFills: every fill, authoritative and complete, with its fee and the
//     profit it closed.
//   - clearinghouseState: the whole perpetuals account, positions and margin,
//     pushed when it changes.
//   - orderUpdates: an order's status changing. A thin record, its coin, side,
//     limit price and sizes and nothing about triggers or reduce-only, so it is
//     used only for the statuses that end an order, see DecodeAccount.

// Fill is one fill as Hyperliquid reports it, on the socket and over REST.
type Fill struct {
	Coin          string `json:"coin"`
	Px            string `json:"px"`
	Sz            string `json:"sz"`
	Side          string `json:"side"`
	Time          int64  `json:"time"`
	StartPosition string `json:"startPosition"`
	Dir           string `json:"dir"`
	ClosedPnl     string `json:"closedPnl"`
	Hash          string `json:"hash"`
	Oid           int64  `json:"oid"`
	Crossed       bool   `json:"crossed"`
	Fee           string `json:"fee"`
	BuilderFee    string `json:"builderFee"`
	Tid           int64  `json:"tid"`
	FeeToken      string `json:"feeToken"`
}

// Domain is this fill as the rest of the terminal reads one.
//
// The fee is the venue's and any builder's together, because both came out of
// the account. Nothing this terminal sends carries a builder, but an order
// placed from another app might.
func (f Fill) Domain() domain.Fill {
	return domain.Fill{
		VenueTradeID: strconv.FormatInt(f.Tid, 10),
		VenueOrderID: strconv.FormatInt(f.Oid, 10),
		Venue:        domain.Hyperliquid,
		Symbol:       SymbolOf(f.Coin),
		Side:         sideOf(f.Side),
		Price:        parseF(f.Px),
		Qty:          parseF(f.Sz),
		Fee:          parseF(f.Fee) + parseF(f.BuilderFee),
		FeeAsset:     strings.ToUpper(f.FeeToken),
		RealizedPnL:  parseF(f.ClosedPnl),
		AtMS:         f.Time,
	}
}

func sideOf(s string) domain.Side {
	if s == "A" {
		return domain.Sell
	}
	return domain.Buy
}

// State is a perpetuals account as clearinghouseState reports it.
type State struct {
	MarginSummary struct {
		AccountValue    string `json:"accountValue"`
		TotalNtlPos     string `json:"totalNtlPos"`
		TotalRawUsd     string `json:"totalRawUsd"`
		TotalMarginUsed string `json:"totalMarginUsed"`
	} `json:"marginSummary"`
	CrossMaintenanceMarginUsed string `json:"crossMaintenanceMarginUsed"`
	Withdrawable               string `json:"withdrawable"`
	AssetPositions             []struct {
		Position struct {
			Coin     string `json:"coin"`
			Szi      string `json:"szi"`
			Leverage struct {
				Type  string  `json:"type"`
				Value float64 `json:"value"`
			} `json:"leverage"`
			EntryPx        string  `json:"entryPx"`
			PositionValue  string  `json:"positionValue"`
			UnrealizedPnl  string  `json:"unrealizedPnl"`
			LiquidationPx  *string `json:"liquidationPx"`
			MarginUsed     string  `json:"marginUsed"`
			ReturnOnEquity string  `json:"returnOnEquity"`
		} `json:"position"`
	} `json:"assetPositions"`
	Time int64 `json:"time"`
}

// Positions are the account's open positions.
//
// The mark is the position's value over its size, the only place Hyperliquid
// states it. Isolated margin is the margin in use less the profit or loss on
// it, which is what was put in; cross margin is the margin in use.
func (s State) Positions() []domain.Position {
	out := make([]domain.Position, 0, len(s.AssetPositions))
	for _, ap := range s.AssetPositions {
		p := ap.Position
		szi := parseF(p.Szi)
		if szi == 0 || p.Coin == "" {
			continue
		}
		size := math.Abs(szi)
		side := domain.Buy
		if szi < 0 {
			side = domain.Sell
		}
		upnl := parseF(p.UnrealizedPnl)
		used := parseF(p.MarginUsed)
		pos := domain.Position{
			Venue: domain.Hyperliquid, Symbol: SymbolOf(p.Coin), Side: side,
			Qty: size, Entry: parseF(p.EntryPx), Mark: parseF(p.PositionValue) / size,
			Leverage: int(p.Leverage.Value), UnrealizedPnL: upnl, MarginUsed: used,
			AtMS: s.Time,
		}
		if p.LiquidationPx != nil {
			pos.LiquidationPx = parseF(*p.LiquidationPx)
		}
		switch strings.ToLower(p.Leverage.Type) {
		case "isolated":
			pos.MarginMode = domain.MarginIsolated
			pos.MarginUsed = used - upnl
			pos.IsolatedWallet = used - upnl
		case "cross":
			pos.MarginMode = domain.MarginCross
		}
		out = append(out, pos)
	}
	return out
}

// Unified reports whether an account mode backs perpetuals with the spot
// balance. Hyperliquid's unified account and portfolio margin do. Every
// other answer, the manual modes and one this code has not met, is read as
// keeping the two apart, which understates rather than overstates.
func Unified(mode string) bool {
	return mode == "unifiedAccount" || mode == "portfolioMargin"
}

// Headline is the account's value and what a new order can draw on, with the
// one-row sheet the ticket sizes against.
//
// On a unified account the USDC sits on the spot side and backs perpetuals
// directly. The perp state alone says the account is worth what has been
// moved across, and the spot sheet alone counts all of that as held, so
// neither is the answer: the account is its spot USDC plus the open positions'
// unrealised profit, and what is free is that less the margin in use. This is
// the figure Hyperliquid's own ticket shows. A manual account is the perp
// state alone, as Balance has it.
func Headline(perp State, spotUSDC float64, unified bool) domain.VenueBalance {
	return HeadlineAll(map[string]State{"": perp}, spotUSDC, unified)
}

// HeadlineAll is Headline over every exchange's state, keyed by its name, ""
// for the main list.
//
// On a unified account the spot USDC backs every exchange at once, so the
// open positions of all of them add their profit to it and their margin to
// what is in use, and each exchange can draw on the same free figure. On a
// manual account each exchange is a purse of its own: the account is worth
// all of them together, but what an order can draw on is what sits in its own
// exchange. The headline's free figure and its sheet are the main list's,
// which every crypto order draws on, and Dexes says what each one has.
func HeadlineAll(perps map[string]State, spotUSDC float64, unified bool) domain.VenueBalance {
	names := make([]string, 0, len(perps))
	for d := range perps {
		names = append(names, d)
	}
	sort.Strings(names)

	var used, upnl, sum float64
	var at int64
	for _, d := range names {
		st := perps[d]
		used += parseF(st.MarginSummary.TotalMarginUsed)
		sum += parseF(st.MarginSummary.AccountValue)
		for _, p := range st.AssetPositions {
			upnl += parseF(p.Position.UnrealizedPnl)
		}
		if st.Time > at {
			at = st.Time
		}
	}
	dexes := make([]domain.DexBalance, 0, len(names))
	if unified {
		eq := spotUSDC + upnl
		free := math.Max(eq-used, 0)
		for _, d := range names {
			dexes = append(dexes, domain.DexBalance{Dex: d, Equity: eq, Free: free})
		}
		return domain.VenueBalance{
			Venue: domain.Hyperliquid, Asset: Settle, Equity: eq, Free: free, FreeKnown: true,
			Assets: []domain.Balance{{Asset: Settle, Free: free, Used: used, Total: eq}},
			Dexes:  dexes, Shared: true,
			AtMS: at,
		}
	}
	for _, d := range names {
		st := perps[d]
		eq := parseF(st.MarginSummary.AccountValue)
		dexes = append(dexes, domain.DexBalance{
			Dex: d, Equity: eq, Free: math.Max(eq-parseF(st.MarginSummary.TotalMarginUsed), 0),
		})
	}
	// The sheet's total is the whole account, every exchange's USDC, because
	// it is what the header adds up: a total of the main purse alone fell by
	// a dollar when a dollar was moved to xyz. Its free figure is the main
	// purse's, what a crypto order can draw on.
	main := perps[""]
	free := math.Max(parseF(main.MarginSummary.AccountValue)-parseF(main.MarginSummary.TotalMarginUsed), 0)
	return domain.VenueBalance{
		Venue: domain.Hyperliquid, Asset: Settle, Equity: sum, Free: free, FreeKnown: true,
		Assets: []domain.Balance{{Asset: Settle, Free: free, Used: used, Total: sum}},
		Dexes:  dexes,
		AtMS:   at,
	}
}

// Balance is the account's headline: its value, and the margin not in use,
// which is what a new order can draw on.
func (s State) Balance() domain.VenueBalance {
	eq := parseF(s.MarginSummary.AccountValue)
	return domain.VenueBalance{
		Venue: domain.Hyperliquid, Asset: Settle, Equity: eq,
		Free: eq - parseF(s.MarginSummary.TotalMarginUsed), FreeKnown: true,
		AtMS: s.Time,
	}
}

// OrderUpdate is one entry on the orderUpdates channel.
type OrderUpdate struct {
	Order struct {
		Coin      string `json:"coin"`
		Side      string `json:"side"`
		LimitPx   string `json:"limitPx"`
		Sz        string `json:"sz"`
		Oid       int64  `json:"oid"`
		Timestamp int64  `json:"timestamp"`
		OrigSz    string `json:"origSz"`
		Cloid     string `json:"cloid"`
	} `json:"order"`
	Status          string `json:"status"`
	StatusTimestamp int64  `json:"statusTimestamp"`
}

// FinalStatus maps the venue's status word to one that ends an order, and
// reports false for a status that does not. Every way Hyperliquid has of
// cancelling, marginCanceled, reduceOnlyCanceled, selfTradeCanceled and the
// rest, ends in Canceled, and every way of refusing in Rejected.
func FinalStatus(status string) (domain.OrderStatus, bool) {
	switch {
	case status == "filled":
		return domain.StatusFilled, true
	case strings.HasSuffix(status, "anceled") || strings.HasSuffix(status, "ancelled"):
		return domain.StatusCanceled, true
	case strings.HasSuffix(status, "ejected"):
		return domain.StatusRejected, true
	}
	return "", false
}

// Domain is the order as far as this thin record can say. Prices are left
// out on purpose: on a trigger order limitPx is the slippage limit the market
// order would cross at, and written over the ledger it would replace the level
// the order was placed at.
func (u OrderUpdate) Domain(status domain.OrderStatus) domain.Order {
	o := u.Order
	orig := parseF(o.OrigSz)
	return domain.Order{
		VenueOrderID:  strconv.FormatInt(o.Oid, 10),
		ClientOrderID: strings.TrimPrefix(strings.ToLower(o.Cloid), "0x"),
		Venue:         domain.Hyperliquid,
		Symbol:        SymbolOf(o.Coin),
		Side:          sideOf(o.Side),
		Qty:           orig,
		FilledQty:     orig - parseF(o.Sz),
		Status:        status,
		AtMS:          u.StatusTimestamp,
	}
}

// AccountFrame is what one account frame said.
type AccountFrame struct {
	// Snapshot marks a userFills frame that replays history on subscribe.
	// Those fills are already on file or will be repaired from REST, and
	// announcing them again would put old fills on screen as new.
	Snapshot bool
	Fills    []domain.Fill
	// Dex is the exchange a State or OpenOrders frame covers, "" for the main
	// list. Each one covers that exchange alone and never the whole account.
	Dex    string
	State  *State
	Orders []domain.Order
	// OpenOrders is the venue's whole list of open orders, when OpenOrdersSeen.
	// An empty list is an answer: nothing is resting.
	OpenOrders     []domain.Order
	OpenOrdersSeen bool
	// SpotUSDC is the spot USDC total, when SpotSeen.
	SpotUSDC float64
	SpotSeen bool
	// Changed is true for any frame that means the account moved, which is
	// the cue to reconcile soon.
	Changed bool
	Ack     bool
}

// DecodeAccount reads one account frame. Pure: bytes in, facts out.
func DecodeAccount(raw []byte) (AccountFrame, error) {
	var f frame
	if err := json.Unmarshal(raw, &f); err != nil {
		return AccountFrame{}, err
	}
	switch f.Channel {
	case "subscriptionResponse", "pong":
		return AccountFrame{Ack: true}, nil
	case "error":
		var msg string
		_ = json.Unmarshal(f.Data, &msg)
		return AccountFrame{}, fmt.Errorf("%w: %s", ErrRefused, msg)

	case "userFills":
		var d struct {
			IsSnapshot bool   `json:"isSnapshot"`
			User       string `json:"user"`
			Fills      []Fill `json:"fills"`
		}
		if err := json.Unmarshal(f.Data, &d); err != nil {
			return AccountFrame{}, err
		}
		out := AccountFrame{Snapshot: d.IsSnapshot, Changed: !d.IsSnapshot && len(d.Fills) > 0}
		for _, fl := range d.Fills {
			out.Fills = append(out.Fills, fl.Domain())
		}
		return out, nil

	case "clearinghouseState":
		var d struct {
			Dex   string `json:"dex"`
			User  string `json:"user"`
			State State  `json:"clearinghouseState"`
		}
		if err := json.Unmarshal(f.Data, &d); err != nil {
			return AccountFrame{}, err
		}
		return AccountFrame{Dex: d.Dex, State: &d.State}, nil

	case "openOrders":
		var d struct {
			Dex    string      `json:"dex"`
			Orders []OpenOrder `json:"orders"`
		}
		if err := json.Unmarshal(f.Data, &d); err != nil {
			return AccountFrame{}, err
		}
		out := AccountFrame{Dex: d.Dex, OpenOrdersSeen: true, OpenOrders: make([]domain.Order, 0, len(d.Orders))}
		for _, o := range d.Orders {
			out.OpenOrders = append(out.OpenOrders, o.Domain())
		}
		return out, nil

	case "spotState":
		var d struct {
			SpotState struct {
				Balances []struct {
					Coin  string `json:"coin"`
					Total string `json:"total"`
				} `json:"balances"`
			} `json:"spotState"`
		}
		if err := json.Unmarshal(f.Data, &d); err != nil {
			return AccountFrame{}, err
		}
		out := AccountFrame{SpotSeen: true}
		for _, b := range d.SpotState.Balances {
			if b.Coin == Settle {
				out.SpotUSDC = parseF(b.Total)
			}
		}
		return out, nil

	case "orderUpdates":
		var list []OrderUpdate
		if err := json.Unmarshal(f.Data, &list); err != nil {
			return AccountFrame{}, err
		}
		out := AccountFrame{Changed: len(list) > 0}
		// A modify replaces the order: the old id is cancelled and a new one
		// opens under the same client id, in the same frame. That cancel is
		// not the order ending, and read as one it closed the ledger row and
		// the bracket planned on it. So the replacement is passed on instead,
		// open, and the ledger follows it to its new id by the client id.
		// An open with no cancel beside it is a new order, and stays unsaid
		// as before: the placement's own answer carries it.
		opened, ended := map[string]bool{}, map[string]bool{}
		for _, u := range list {
			if u.Order.Cloid == "" {
				continue
			}
			if u.Status == "open" {
				opened[u.Order.Cloid] = true
			} else if st, final := FinalStatus(u.Status); final && st == domain.StatusCanceled {
				ended[u.Order.Cloid] = true
			}
		}
		for _, u := range list {
			if c := u.Order.Cloid; c != "" && opened[c] && ended[c] {
				if u.Status == "open" {
					out.Orders = append(out.Orders, u.Domain(domain.StatusOpen))
				}
				continue
			}
			if st, final := FinalStatus(u.Status); final {
				out.Orders = append(out.Orders, u.Domain(st))
			}
		}
		return out, nil
	}
	return AccountFrame{}, nil
}

// OpenOrder is one order in the venue's list of open orders, the same shape
// on the openOrders channel as in the frontendOpenOrders listing.
type OpenOrder struct {
	Coin           string `json:"coin"`
	Side           string `json:"side"`
	LimitPx        string `json:"limitPx"`
	Sz             string `json:"sz"`
	Oid            int64  `json:"oid"`
	Timestamp      int64  `json:"timestamp"`
	IsTrigger      bool   `json:"isTrigger"`
	TriggerPx      string `json:"triggerPx"`
	IsPositionTpsl bool   `json:"isPositionTpsl"`
	ReduceOnly     bool   `json:"reduceOnly"`
	OrderType      string `json:"orderType"`
	OrigSz         string `json:"origSz"`
	Cloid          string `json:"cloid"`
}

// Domain is the order the way the REST listing reads it, so the two sources
// agree about every order. A trigger order's limit price is only the slippage
// cap its market order fires with, so it is not the order's price: a stop
// entry is a stop at its trigger, and a target or stop on a position is that
// level, sized zero when it closes the whole position.
func (o OpenOrder) Domain() domain.Order {
	orig, left := parseF(o.OrigSz), parseF(o.Sz)
	out := domain.Order{
		VenueOrderID:  strconv.FormatInt(o.Oid, 10),
		ClientOrderID: strings.TrimPrefix(strings.ToLower(o.Cloid), "0x"),
		Venue:         domain.Hyperliquid,
		Symbol:        SymbolOf(o.Coin),
		Side:          sideOf(o.Side),
		Type:          domain.Limit,
		Qty:           orig,
		FilledQty:     orig - left,
		ReduceOnly:    o.ReduceOnly,
		ClosePosition: o.IsPositionTpsl,
		Purpose:       domain.PurposeEntry,
		Status:        domain.StatusOpen,
		AtMS:          o.Timestamp,
	}
	if out.FilledQty > 0 {
		out.Status = domain.StatusPartial
	}
	if !o.IsTrigger {
		out.Price = parseF(o.LimitPx)
		return out
	}
	out.TriggerPrice = parseF(o.TriggerPx)
	if strings.Contains(o.OrderType, "Market") {
		out.Type = domain.Market
	}
	switch {
	case !o.ReduceOnly && !o.IsPositionTpsl:
		out.Type = domain.Stop
	case strings.HasPrefix(o.OrderType, "Take Profit"):
		out.Purpose = domain.PurposeTP
	default:
		out.Purpose = domain.PurposeSL
	}
	return out
}

// OrderRecord is one order with where it stands, as orderStatus reports it
// and historicalOrders lists it: the order, its status word, and when it got
// that status.
type OrderRecord struct {
	Order           OpenOrder `json:"order"`
	Status          string    `json:"status"`
	StatusTimestamp int64     `json:"statusTimestamp"`
}

// Domain is the order as it now stands. Read the same way as the open orders
// list, with the status the venue gave it: open, or triggered and so open as a
// market order, or one of its ways of ending. A status word this does not know
// is unknown rather than a guess, so the reconciler asks again.
func (r OrderRecord) Domain() domain.Order {
	out := r.Order.Domain()
	switch r.Status {
	case "open", "triggered":
		return out
	}
	if st, final := FinalStatus(r.Status); final {
		out.Status = st
		return out
	}
	out.Status = domain.StatusUnknown
	return out
}
