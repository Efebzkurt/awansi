package propr

import (
	"encoding/json"
	"strconv"
	"strings"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// What Propr sends, as it was read off the wire on 2026-11-30. Every figure is
// a decimal string. Fields this terminal has no use for are left out.

type wireOrder struct {
	OrderID            string  `json:"orderId"`
	IntentID           string  `json:"intentId"`
	OrderGroupID       *string `json:"orderGroupId"`
	PositionID         *string `json:"positionId"`
	Asset              string  `json:"asset"`
	Type               string  `json:"type"`
	Side               string  `json:"side"`
	PositionSide       string  `json:"positionSide"`
	Status             string  `json:"status"`
	Quantity           string  `json:"quantity"`
	Price              *string `json:"price"`
	TriggerPrice       *string `json:"triggerPrice"`
	ReduceOnly         bool    `json:"reduceOnly"`
	ClosePosition      bool    `json:"closePosition"`
	CumulativeQuantity string  `json:"cumulativeQuantity"`
	CumulativeQuote    string  `json:"cumulativeQuote"`
	TimeInForce        string  `json:"timeInForce"`
	AverageFillPrice   *string `json:"averageFillPrice"`
	CancellationReason *string `json:"cancellationReason"`
	CreatedAt          string  `json:"createdAt"`
	UpdatedAt          string  `json:"updatedAt"`
}

type wirePosition struct {
	PositionID       string `json:"positionId"`
	Asset            string `json:"asset"`
	PositionSide     string `json:"positionSide"`
	Status           string `json:"status"`
	Quantity         string `json:"quantity"`
	EntryPrice       string `json:"entryPrice"`
	MarkPrice        string `json:"markPrice"`
	LiquidationPrice string `json:"liquidationPrice"`
	UnrealizedPnl    string `json:"unrealizedPnl"`
	MarginUsed       string `json:"marginUsed"`
	Leverage         string `json:"leverage"`
	MarginMode       string `json:"marginMode"`
	UpdatedAt        string `json:"updatedAt"`
}

type wireTrade struct {
	TradeID       string `json:"tradeId"`
	OrderID       string `json:"orderId"`
	PositionID    string `json:"positionId"`
	Asset         string `json:"asset"`
	Side          string `json:"side"`
	PositionSide  string `json:"positionSide"`
	Type          string `json:"type"`
	LiquidityType string `json:"liquidityType"`
	Quantity      string `json:"quantity"`
	Price         string `json:"price"`
	QuoteQuantity string `json:"quoteQuantity"`
	Fee           string `json:"fee"`
	FeeAsset      string `json:"feeAsset"`
	RealizedPnl   string `json:"realizedPnl"`
	// PositionSizeBefore is the size of the position on PositionSide before
	// this trade, unsigned (read 2026-12-02). What the position history is
	// built from.
	PositionSizeBefore string `json:"positionSizeBefore"`
	ExecutedAt         string `json:"executedAt"`
}

// wireAccount is the trading account, as the active attempt embeds it and as
// account.updated sends it.
type wireAccount struct {
	AccountID          string `json:"accountId"`
	Type               string `json:"type"`
	Currency           string `json:"currency"`
	Balance            string `json:"balance"`
	HighWaterMark      string `json:"highWaterMark"`
	TotalUnrealizedPnl string `json:"totalUnrealizedPnl"`
	MarginBalance      string `json:"marginBalance"`
	AvailableBalance   string `json:"availableBalance"`
	TotalInitialMargin string `json:"totalInitialMargin"`
	UpdatedAt          string `json:"updatedAt"`
}

type wirePhaseRules struct {
	PhaseID             string `json:"phaseId"`
	Order               int    `json:"order"`
	ProfitTargetPercent string `json:"profitTargetPercent"`
	MaxDailyLossPercent string `json:"maxDailyLossPercent"`
	MaxDrawdownPercent  string `json:"maxDrawdownPercent"`
	DrawdownType        string `json:"drawdownType"`
}

type wireAttempt struct {
	AttemptID      string `json:"attemptId"`
	AccountID      string `json:"accountId"`
	Status         string `json:"status"`
	CurrentPhaseID string `json:"currentPhaseId"`
	StartedAt      string `json:"startedAt"`
	Phases         []struct {
		AttemptPhaseID  string `json:"attemptPhaseId"`
		PhaseID         string `json:"phaseId"`
		StartingBalance string `json:"startingBalance"`
	} `json:"phases"`
	Account   wireAccount `json:"account"`
	Challenge struct {
		Slug           string           `json:"slug"`
		Name           text             `json:"name"`
		InitialBalance string           `json:"initialBalance"`
		Phases         []wirePhaseRules `json:"phases"`
	} `json:"challenge"`
}

// text is a name Propr sends either as one string or as a map of languages
// ("en", "fr", ...), depending on the answer. English is read from a map.
type text string

func (t *text) UnmarshalJSON(b []byte) error {
	var s string
	if json.Unmarshal(b, &s) == nil {
		*t = text(s)
		return nil
	}
	var m map[string]string
	if err := json.Unmarshal(b, &m); err != nil {
		*t = ""
		return nil
	}
	if v := m["en"]; v != "" {
		*t = text(v)
		return nil
	}
	for _, v := range m {
		*t = text(v)
		break
	}
	return nil
}

type wireMarginConfig struct {
	ConfigID   string `json:"configId"`
	Asset      string `json:"asset"`
	MarginMode string `json:"marginMode"`
	Leverage   string `json:"leverage"`
}

type wireLeverageLimits struct {
	Defaults  map[string]int `json:"defaults"`
	Overrides map[string]int `json:"overrides"`
}

// orderRequest is one order as Propr takes it.
type orderRequest struct {
	AccountID     string `json:"accountId"`
	IntentID      string `json:"intentId"`
	PositionID    string `json:"positionId,omitempty"`
	Exchange      string `json:"exchange"`
	Type          string `json:"type"`
	Side          string `json:"side"`
	PositionSide  string `json:"positionSide"`
	ProductType   string `json:"productType"`
	TimeInForce   string `json:"timeInForce"`
	Asset         string `json:"asset"`
	Base          string `json:"base"`
	Quote         string `json:"quote"`
	Quantity      string `json:"quantity"`
	Price         string `json:"price,omitempty"`
	TriggerPrice  string `json:"triggerPrice,omitempty"`
	ReduceOnly    bool   `json:"reduceOnly"`
	ClosePosition bool   `json:"closePosition"`
}

type ordersRequest struct {
	OrderGroupID string         `json:"orderGroupId,omitempty"`
	Orders       []orderRequest `json:"orders"`
}

// symbolOf is this terminal's name for a Propr asset, which is Hyperliquid's
// coin: "BTC" to BTCUSDC, "xyz:TSLA" to XYZ:TSLAUSDC.
func symbolOf(asset string) domain.Symbol { return hyperliquid.SymbolOf(asset) }

func num(s string) float64 {
	f, _ := strconv.ParseFloat(strings.TrimSpace(s), 64)
	return f
}

func nump(s *string) float64 {
	if s == nil {
		return 0
	}
	return num(*s)
}

func ms(ts string) int64 {
	t, err := time.Parse(time.RFC3339Nano, ts)
	if err != nil {
		return 0
	}
	return t.UnixMilli()
}

func sideOf(s string) domain.Side {
	if s == "sell" {
		return domain.Sell
	}
	return domain.Buy
}

func statusOf(s string) domain.OrderStatus {
	switch s {
	case "pending", "open":
		return domain.StatusOpen
	case "partially_filled":
		return domain.StatusPartial
	case "filled":
		return domain.StatusFilled
	case "cancelled", "canceled":
		return domain.StatusCanceled
	case "rejected":
		return domain.StatusRejected
	case "expired":
		return domain.StatusExpired
	}
	return domain.StatusUnknown
}

// domainOrder is a Propr order as this terminal knows orders.
//
// Propr's types map onto three things here. A market or a limit is an entry
// (or a close, when it reduces). A take-profit is a target leg. A stop is a
// stop-loss leg when it reduces, and a stop entry when it does not. A leg is a
// market order with a trigger, as Hyperliquid's are, so the chart draws both
// venues' legs the same way.
func (o wireOrder) domain() domain.Order {
	out := domain.Order{
		VenueOrderID:  o.OrderID,
		ClientOrderID: coidOf(o.IntentID),
		Venue:         domain.Propr,
		Symbol:        symbolOf(o.Asset),
		Purpose:       domain.PurposeEntry,
		Side:          sideOf(o.Side),
		Qty:           num(o.Quantity),
		FilledQty:     num(o.CumulativeQuantity),
		AvgPrice:      nump(o.AverageFillPrice),
		Price:         nump(o.Price),
		TriggerPrice:  nump(o.TriggerPrice),
		ReduceOnly:    o.ReduceOnly,
		ClosePosition: o.ClosePosition,
		Status:        statusOf(o.Status),
		AtMS:          ms(o.UpdatedAt),
	}
	if out.AtMS == 0 {
		out.AtMS = ms(o.CreatedAt)
	}
	if o.CancellationReason != nil && out.Status == domain.StatusRejected {
		out.RejectReason = strings.ReplaceAll(*o.CancellationReason, "_", " ")
	}
	switch {
	case o.Type == "market":
		out.Type = domain.Market
	case o.Type == "limit":
		out.Type = domain.Limit
	case strings.HasPrefix(o.Type, "take_profit"):
		out.Type, out.Purpose = domain.Market, domain.PurposeTP
	case strings.HasPrefix(o.Type, "stop") && o.ReduceOnly:
		out.Type, out.Purpose = domain.Market, domain.PurposeSL
	default:
		out.Type = domain.Stop
	}
	return out
}

// isLeg is a target or a stop on a position, rather than an order that opens
// or closes one by itself.
func (o wireOrder) isLeg() bool {
	return strings.HasPrefix(o.Type, "take_profit") || (strings.HasPrefix(o.Type, "stop") && o.ReduceOnly)
}

// live is an order still waiting: open, or a leg pending its entry.
func (o wireOrder) live() bool {
	return o.Status == "open" || o.Status == "pending" || o.Status == "partially_filled"
}

// domain is a Propr position on this terminal's one-way terms: a long is a
// buy, a short a sell.
func (p wirePosition) domain() domain.Position {
	side := domain.Buy
	if p.PositionSide == "short" {
		side = domain.Sell
	}
	lev, _ := strconv.Atoi(strings.SplitN(p.Leverage, ".", 2)[0])
	mode := p.MarginMode
	if mode != domain.MarginIsolated {
		mode = domain.MarginCross
	}
	return domain.Position{
		Venue: domain.Propr, Symbol: symbolOf(p.Asset), Side: side,
		Qty: num(p.Quantity), Entry: num(p.EntryPrice), Mark: num(p.MarkPrice),
		UnrealizedPnL: num(p.UnrealizedPnl), LiquidationPx: num(p.LiquidationPrice),
		MarginUsed: num(p.MarginUsed), Leverage: lev, MarginMode: mode,
		AtMS: ms(p.UpdatedAt),
	}
}

func (t wireTrade) domain() domain.Fill {
	asset := t.FeeAsset
	if asset == "" {
		asset = settle
	}
	return domain.Fill{
		VenueTradeID: t.TradeID, VenueOrderID: t.OrderID, Venue: domain.Propr,
		Symbol: symbolOf(t.Asset), Side: sideOf(t.Side),
		Price: num(t.Price), Qty: num(t.Quantity),
		Fee: num(t.Fee), FeeAsset: asset, RealizedPnL: num(t.RealizedPnl),
		AtMS: ms(t.ExecutedAt),
	}
}

// settle is what every Propr account is kept in.
const settle = "USDC"

// balance is the account as the header and the order path read one. Equity
// is the margin balance (cash plus open profit), free is what Propr says is
// available for a new order.
func (a wireAccount) balance() domain.VenueBalance {
	equity := num(a.MarginBalance)
	if equity == 0 && a.MarginBalance == "" {
		equity = num(a.Balance) + num(a.TotalUnrealizedPnl)
	}
	free := num(a.AvailableBalance)
	return domain.VenueBalance{
		Venue: domain.Propr, Asset: settle, Equity: equity, Free: free, FreeKnown: true,
		Assets: []domain.Balance{{Asset: settle, Free: free, Used: equity - free, Total: equity}},
		AtMS:   time.Now().UnixMilli(),
	}
}
