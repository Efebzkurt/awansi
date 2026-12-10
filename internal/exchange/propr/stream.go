package propr

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sort"
	"sync"
	"time"

	"github.com/coder/websocket"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/wsconn"
)

// Stream relays the account to the daemon for as long as ctx lives.
//
// Propr's socket says what happens to orders, positions, fills and the
// balance as it happens, and every quarter second it sends the mark of every
// market. A position's profit is not resent when the mark moves, so it is
// worked out here from Propr's own marks, at most once a second, which keeps
// the figures on screen the ones Propr judges the challenge by.
//
// Each time the socket opens the account is read whole over REST and sent as
// a snapshot, which repairs whatever happened while it was down. While it is
// down the same read runs every pollEvery.
func (t *Trader) Stream(ctx context.Context, sink func(domain.AccountEvent)) {
	s := &stream{t: t, sink: sink, held: map[string]wirePosition{}}
	conn := wsconn.New(wsconn.Config{
		Name: "propr account",
		URL:  t.wsURL,
		Dial: t.dial,
		OnConnect: func(ctx context.Context, _ *wsconn.Conn) error {
			s.state(true, "")
			s.snapshot(ctx)
			return nil
		},
		OnMessage: s.onMessage,
		OnState: func(st wsconn.State) {
			if st != wsconn.StateOpen {
				s.state(false, "reconnecting to Propr")
			}
		},
		ReadLimit: 4 << 20,
		Log:       t.log,
	})
	go s.pollWhileDown(ctx, conn)
	_ = conn.Run(ctx)
}

const (
	pollEvery = 10 * time.Second
	markEvery = time.Second
)

// dial opens Propr's socket with the key in its header.
func (t *Trader) dial(ctx context.Context, url string, readLimit int64) (wsconn.Link, error) {
	ws, _, err := websocket.Dial(ctx, url, &websocket.DialOptions{
		HTTPHeader: http.Header{"X-API-Key": {t.api.key}},
	})
	if err != nil {
		return nil, err
	}
	ws.SetReadLimit(readLimit)
	return link{ws}, nil
}

type link struct{ ws *websocket.Conn }

func (l link) Read(ctx context.Context) ([]byte, error) {
	_, raw, err := l.ws.Read(ctx)
	return raw, err
}
func (l link) Write(ctx context.Context, p []byte) error {
	return l.ws.Write(ctx, websocket.MessageText, p)
}
func (l link) Close() { _ = l.ws.CloseNow() }

type stream struct {
	t    *Trader
	sink func(domain.AccountEvent)

	mu   sync.Mutex
	held map[string]wirePosition // open positions by Propr id
	// entered is when each market's position was entered, see noteTrades.
	entered   map[domain.Symbol]int64
	account   wireAccount
	marksSent time.Time
}

func (s *stream) emit(e domain.AccountEvent) {
	e.Venue = domain.Propr
	if e.Kind == domain.AccountPosition && e.Position != nil && e.Position.Qty != 0 {
		s.mu.Lock()
		at := s.entered[e.Position.Symbol]
		s.mu.Unlock()
		if at > 0 {
			p := *e.Position
			p.EnteredMS = at
			e.Position = &p
		}
	}
	if e.AtMS == 0 {
		e.AtMS = time.Now().UnixMilli()
	}
	s.sink(e)
}

func (s *stream) state(connected bool, note string) {
	s.emit(domain.AccountEvent{Kind: domain.AccountState, State: &domain.StreamState{
		Venue: domain.Propr, Connected: connected, Note: note,
	}})
}

// snapshot reads the account whole and sends it: balance, positions, and
// what rests.
func (s *stream) snapshot(ctx context.Context) {
	a, err := s.t.active(ctx, true)
	if err != nil {
		s.t.log.Warn("reading the account", "err", err)
		return
	}
	s.setAccount(a.Account)
	b := a.Account.balance()
	s.emit(domain.AccountEvent{Kind: domain.AccountBalance, Balance: &b})

	// When each open position was entered, from the latest trades, before the
	// positions are said. One page: a position opened further back than that
	// is drawn without its entry path.
	if trs, err := s.t.recentTrades(ctx, a.AccountID); err == nil {
		s.noteTrades(trs)
	}
	raw, err := s.t.openPositions(ctx, a.AccountID)
	if err == nil {
		s.mu.Lock()
		s.held = map[string]wirePosition{}
		for _, p := range raw {
			if num(p.Quantity) != 0 {
				s.held[p.PositionID] = p
			}
		}
		s.mu.Unlock()
		for _, p := range netPositions(raw, nil) {
			p := p
			s.emit(domain.AccountEvent{Kind: domain.AccountPosition, Position: &p})
		}
	}
	if live, err := s.t.liveOrders(ctx, a.AccountID); err == nil {
		for _, o := range live {
			d := o.domain()
			s.emit(domain.AccountEvent{Kind: domain.AccountOrder, Order: &d})
		}
	}
}

func (s *stream) setAccount(a wireAccount) {
	s.mu.Lock()
	s.account = a
	s.mu.Unlock()
}

func (s *stream) pollWhileDown(ctx context.Context, conn *wsconn.Conn) {
	tick := time.NewTicker(pollEvery)
	defer tick.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-tick.C:
			if !conn.Connected() {
				s.snapshot(ctx)
			}
		}
	}
}

type frame struct {
	Type string          `json:"type"`
	Data json.RawMessage `json:"data"`
}

func (s *stream) onMessage(raw []byte, atMS int64) {
	var f frame
	if json.Unmarshal(raw, &f) != nil {
		return
	}
	switch f.Type {
	case "order.created", "order.updated", "order.cancelled", "order.triggered",
		"order.filled", "order.partially_filled":
		var o wireOrder
		if json.Unmarshal(f.Data, &o) != nil {
			return
		}
		d := o.domain()
		s.emit(domain.AccountEvent{Kind: domain.AccountOrder, Order: &d, AtMS: atMS})

	case "trade.created":
		var tr wireTrade
		if json.Unmarshal(f.Data, &tr) != nil {
			return
		}
		d := tr.domain()
		s.emit(domain.AccountEvent{Kind: domain.AccountFill, Fill: &d, AtMS: atMS})
		// Propr says the position opened before the trade that opened it, so
		// a new entry time is said again on what is held.
		if s.noteTrades([]wireTrade{tr}) {
			s.mu.Lock()
			raw := make([]wirePosition, 0, len(s.held))
			for _, p := range s.held {
				raw = append(raw, p)
			}
			s.mu.Unlock()
			for _, p := range netPositions(raw, nil) {
				p := p
				s.emit(domain.AccountEvent{Kind: domain.AccountPosition, Position: &p, AtMS: atMS})
			}
		}

	case "position.opened", "position.updated", "position.closed", "position.liquidated":
		var p wirePosition
		if json.Unmarshal(f.Data, &p) != nil {
			return
		}
		closed := f.Type == "position.closed" || f.Type == "position.liquidated" || num(p.Quantity) == 0
		s.mu.Lock()
		if closed {
			delete(s.held, p.PositionID)
		} else {
			s.held[p.PositionID] = p
		}
		s.mu.Unlock()
		d := p.domain()
		if closed {
			d.Qty = 0
		}
		s.emit(domain.AccountEvent{Kind: domain.AccountPosition, Position: &d, AtMS: atMS})

	case "account.updated":
		var a wireAccount
		if json.Unmarshal(f.Data, &a) != nil {
			return
		}
		s.setAccount(a)
		b := a.balance()
		s.emit(domain.AccountEvent{Kind: domain.AccountBalance, Balance: &b, AtMS: atMS})

	case "mark.updated":
		s.onMarks(f.Data)
	}
}

// onMarks moves each held position's mark and profit to Propr's latest mark,
// and the equity with them, at most once every markEvery.
func (s *stream) onMarks(data json.RawMessage) {
	var m struct {
		Marks map[string]map[string]string `json:"marks"`
	}
	if json.Unmarshal(data, &m) != nil {
		return
	}
	marks := m.Marks["hyperliquid"]

	// Every frame, not once a second: a breakout entry goes the moment its
	// level is reached. See held.go.
	for _, h := range s.t.noteMarks(marks) {
		go s.fire(h)
	}

	s.mu.Lock()
	if len(s.held) == 0 || time.Since(s.marksSent) < markEvery {
		s.mu.Unlock()
		return
	}
	s.mu.Unlock()

	s.mu.Lock()
	s.marksSent = time.Now()
	var moved []domain.Position
	upnl := 0.0
	for id, p := range s.held {
		mark, ok := marks[p.Asset]
		if ok && mark != p.MarkPrice {
			p.MarkPrice = mark
			p.UnrealizedPnl = formatPnl(p)
			s.held[id] = p
			moved = append(moved, p.domain())
		}
		upnl += num(p.UnrealizedPnl)
	}
	acct := s.account
	s.mu.Unlock()

	for i := range moved {
		s.emit(domain.AccountEvent{Kind: domain.AccountPosition, Position: &moved[i]})
	}
	if len(moved) > 0 && acct.AccountID != "" {
		b := acct.balance()
		b.Equity = num(acct.Balance) + upnl
		b.Assets[0].Total = b.Equity
		b.Assets[0].Used = b.Equity - b.Free
		s.emit(domain.AccountEvent{Kind: domain.AccountBalance, Balance: &b})
	}
}

// fire sends a held stop whose level the mark reached, and tells the account
// what it became: the market order, which the ledger row turns into, or a
// refusal the person is told about.
func (s *stream) fire(h *heldStop) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	o, err := s.t.fire(ctx, h)
	if err == nil {
		hand := handover(o)
		s.emit(domain.AccountEvent{Kind: domain.AccountOrder, Order: &hand})
	}
	s.emit(domain.AccountEvent{Kind: domain.AccountOrder, Order: &o})
	if err != nil {
		s.emit(domain.AccountEvent{Kind: domain.AccountNotice, Notice: &domain.Notice{
			Level: "error", Title: "Breakout Entry Not Sent", Symbol: h.Symbol,
			Detail: fmt.Sprintf("%s reached %s and the market order was refused: %v", h.Symbol, h.Trigger, err),
		}})
	}
}

// formatPnl is a position's open profit at its mark.
func formatPnl(p wirePosition) string {
	d := num(p.MarkPrice) - num(p.EntryPrice)
	if p.PositionSide == "short" {
		d = -d
	}
	return jsonNum(d * num(p.Quantity))
}

func jsonNum(v float64) string {
	b, _ := json.Marshal(v)
	return string(b)
}

// noteTrades carries when each market's position was entered over trades, in
// any order, and says whether any time changed. Entered is the trade that
// opened the position from flat or flipped it to the other side; one that
// adds or trims leaves it, one that closes it forgets the market. A trade
// that does not say what the position was before it is passed over.
func (s *stream) noteTrades(trs []wireTrade) bool {
	sorted := append([]wireTrade(nil), trs...)
	sort.SliceStable(sorted, func(i, j int) bool { return ms(sorted[i].ExecutedAt) < ms(sorted[j].ExecutedAt) })
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.entered == nil {
		s.entered = map[domain.Symbol]int64{}
	}
	changed := false
	for _, tr := range sorted {
		before := signedBefore(tr.PositionSide, tr.PositionSizeBefore)
		if before == "" {
			continue
		}
		start := num(before)
		qty := num(tr.Quantity)
		if sideOf(tr.Side) == domain.Sell {
			qty = -qty
		}
		end := start + qty
		sym := symbolOf(tr.Asset)
		flat := func(q float64) bool { return math.Abs(q) < 1e-12 }
		switch {
		case flat(end):
			if _, ok := s.entered[sym]; ok {
				delete(s.entered, sym)
				changed = true
			}
		case flat(start) || math.Signbit(start) != math.Signbit(end):
			if at := ms(tr.ExecutedAt); s.entered[sym] != at {
				s.entered[sym] = at
				changed = true
			}
		}
	}
	return changed
}

// recentTrades is the account's latest page of trades, newest first.
func (t *Trader) recentTrades(ctx context.Context, acct string) ([]wireTrade, error) {
	cctx, cancel := t.call(ctx)
	defer cancel()
	var resp page[wireTrade]
	if err := t.api.do(cctx, "GET", fmt.Sprintf("/accounts/%s/trades?limit=%d&offset=0", acct, pageRows), nil, &resp); err != nil {
		return nil, err
	}
	return resp.Data, nil
}
