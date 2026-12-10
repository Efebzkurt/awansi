// One browser tab, and the socket it holds open.
//
// Split out of server.go, which had the whole of this alongside the REST
// handlers and the struct they hang off. Nothing here changed in the move; the
// account half of a session already lived next door in session_account.go and
// this is the other half finally sitting beside it.
//
// The shape: handleWS accepts the upgrade and builds a session, run owns the
// two tickers and the pending set, readLoop takes what the tab asks for, and
// send is the only thing that writes to the socket.

package server

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"sync"
	"time"

	"github.com/coder/websocket"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/gin-gonic/gin"
)

// writeTimeout bounds a single frame write, so one wedged tab cannot hold its
// own writer goroutine forever.
const writeTimeout = 10 * time.Second

// tabSilenceLimit is how long a tab may say nothing before its feeds are let
// go.
//
// The browser pings every five seconds, so this is thirty-six missed
// heartbeats: long enough that a throttled background tab, a laptop lid or a
// tunnel switch cannot trip it, short enough that a tab which is genuinely gone
// stops holding a venue socket, a book and a range aggregator open behind it.
//
// A tab that is merely quiet is not a tab that is gone, but a tab that has
// not spoken in three minutes has either died in a way TCP did not report or
// has reconnected elsewhere, and in both cases what it left here is waste.
const tabSilenceLimit = 3 * time.Minute

// loopSlipLimit is how long one piece of work may hold the session loop before
// the delay is worth a line in the log.
//
// A second is far past anything this loop is meant to do. It flushes every
// 66ms, so a second is fifteen flushes that did not happen, which on screen is
// every chart, the ladder and the watchlist standing still together.
const loopSlipLimit = time.Second

func (s *Server) handleWS(gc *gin.Context) {
	// gc rather than c: the socket below is called c, and it was called that
	// first.
	w, r := gc.Writer, gc.Request
	opts := &websocket.AcceptOptions{}
	if s.auth == nil {
		// No accounts: the daemon is bound to loopback (validateBind enforces
		// it) and the page and socket are the same origin in every supported
		// deployment, served by this binary, or proxied to it by Vite in dev.
		opts.OriginPatterns = []string{"*"}
	} else {
		// With accounts this must be an exact list, and never a wildcard.
		//
		// The session cookie rides the upgrade automatically, so any page
		// allowed to connect could open this socket as the signed-in user and
		// trade with their money. A wildcard here would make every website on
		// the internet a trading client for whoever is logged in.
		opts.OriginPatterns = s.auth.Origins
	}
	c, err := websocket.Accept(w, r, opts)
	if err != nil {
		return
	}
	defer c.CloseNow()

	ctx, cancel := context.WithCancel(r.Context())
	defer cancel()

	// Resolved once, at upgrade. A socket outlives the request that opened it,
	// so the identity is captured here rather than looked up per frame, and
	// re-checked against the store whenever it is about to matter.
	user, authed := UserFrom(r.Context())

	sess := &session{
		srv: s, conn: c, log: s.log,
		user: user, authed: authed,
		held:    make(map[string]*held),
		pending: make(map[string]feed.Update, 16),
	}
	defer sess.releaseAll()
	sess.run(ctx)
}

// session is one browser tab.
type session struct {
	srv  *Server
	conn *websocket.Conn
	log  *slog.Logger

	// Who opened this socket. Zero and false when nobody is signed in, which is
	// a supported state: the terminal draws public market data either way.
	user   store.User
	authed bool

	mu   sync.Mutex
	held map[string]*held

	// When this tab last said anything at all, including its heartbeat. The
	// clock the aliveness check above reads.
	heardAt time.Time

	// pending holds the newest update per (kind, symbol, interval). A candle
	// superseded 40ms ago is not worth a frame, but a candle for a *different*
	// pane is, which is why the key is not just the kind.
	pending map[string]feed.Update
	final   []feed.Update

	// How wide a band this tab wants its depth in, and how many of them.
	//
	// Grouping happens here rather than in the browser because of what it costs
	// to do it there. A band a hundred dollars wide covers a thousand levels of
	// BTCUSDT, so a tab that grouped for itself would need the whole book on the
	// wire, sixty kilobytes, ten times a second, to fill a panel that shows
	// twenty-seven rows. Grouped here, the same panel costs forty bands.
	depthStep float64

	// The symbols this tab wants a price for, the venue they are on, and the
	// hold it has on that board's subscription to them.
	watch      []domain.Symbol
	watchVenue domain.Venue
	watchRel   func()

	// The same for the marks this tab wants, on the mark board. marksSent is
	// the time of the last mark sent per market, and belongs to the write loop
	// alone, which is the only reader of it; marksSentOn is the venue it is for.
	marks       []domain.Symbol
	marksVenue  domain.Venue
	marksRel    func()
	marksSent   map[domain.Symbol]int64
	marksSentOn domain.Venue

	// The market the trades widget shows, the hold on the board's
	// subscription to it, and the number of the last print sent. See
	// session_tape.go.
	tapeSym   domain.Symbol
	tapeVenue domain.Venue
	tapeRel   func()
	tapeSent  int64

	updates chan feed.Update

	// The account half: one hold per connected venue, and the events they
	// produce on their way to this tab.
	accounts   []*acctHold
	acctEvents chan domain.AccountEvent
	acctOut    []envelope
}

func (s *session) run(ctx context.Context) {
	s.heard()
	s.updates = make(chan feed.Update, 1024)
	s.acctEvents = make(chan domain.AccountEvent, 512)

	go s.readLoop(ctx)

	hello := envelope{T: "hello", Version: s.srv.label()}
	if s.authed {
		hello.Auth = s.srv.authFrame(s.user)
	}
	s.send(ctx, hello)

	// The private streams, if this tab belongs to somebody. Started here rather
	// than lazily: the header shows balances from the first paint, and a total
	// that fills in a second late reads as a total that was wrong.
	s.timed("attaching the private streams", func() { s.attachAccounts(ctx) })
	defer s.releaseAccounts()

	tick := time.NewTicker(coalesceEvery)
	defer tick.Stop()
	watch := time.NewTicker(watchEvery)
	defer watch.Stop()
	acct := time.NewTicker(accountFlush)
	defer acct.Stop()
	// A socket outlives the session that opened it, so validity is rechecked
	// rather than assumed for as long as the tab stays open.
	recheck := time.NewTicker(60 * time.Second)
	defer recheck.Stop()

	// Whether the tab is still on the other end.
	//
	// A TCP connection that is never written to can stay open in this process
	// long after the browser it belonged to is gone, a laptop that slept, a
	// network that changed, a tab killed by the operating system. Nothing here
	// noticed, so the session went on holding its feeds, its range aggregators
	// and its private streams for a reader that no longer existed.
	//
	// A ping is the cheapest thing that fails when that has happened: the
	// protocol answers it without waking the page, and a connection that cannot
	// carry one is not a connection. The write is what fails, and failing is
	// the point.
	//
	// Longer than the browser's own heartbeat on purpose. The tab pings every
	// five seconds and this is a backstop for the case where it cannot, not a
	// second timer racing the first.
	alive := time.NewTicker(30 * time.Second)
	defer alive.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case u := <-s.updates:
			s.stage(u)
		case e := <-s.acctEvents:
			s.stageAccount(e)
		case <-tick.C:
			if !s.flush(ctx) {
				return
			}
		case <-acct.C:
			if !s.flushAccount(ctx) {
				return
			}
		case <-recheck.C:
			s.timed("the minute recheck", func() { s.recheckAuth(ctx) })
		case <-alive.C:
			// Read side only. The first version of this pinged the tab from
			// here, and websocket.Ping waits for the pong, on this
			// goroutine, which is the session's only writer. A tab that was
			// slow to answer therefore stopped every chart it had for as long
			// as it took, which is the fault this check exists to catch,
			// caused by the check itself.
			//
			// Nothing has to be sent anyway: the browser speaks every five
			// seconds on its own, so the last thing it said is a good enough
			// clock, and reading it costs a mutex.
			if quiet := s.sinceHeard(); quiet > tabSilenceLimit {
				s.log.Debug("tab has not spoken; letting it go", "quiet", quiet)
				return
			}
		case <-watch.C:
			if rows := s.watchRows(); len(rows) > 0 {
				if !s.send(ctx, envelope{T: "tickers", Tickers: rows}) {
					return
				}
			}
			if venue, marks := s.newMarks(); len(marks) > 0 {
				if !s.send(ctx, envelope{T: "marks", Venue: venue, Marks: marks}) {
					return
				}
			}
			if venue, sym, prints := s.newTape(); len(prints) > 0 {
				if !s.send(ctx, envelope{T: "trades", Venue: venue, Symbol: sym, Trades: prints}) {
					return
				}
			}
		}
	}
}

// timed runs work on the session loop and reports it when it took long enough
// to have held the screen still.
//
// The loop in run is the only writer to the socket, so anything slow on it is
// a terminal that has stopped updating, and it is invisible from the other
// end: the browser's heartbeat is answered by the read loop, which is a
// different goroutine and carries on regardless, so the tab keeps receiving
// frames and keeps calling the connection live over prices that are not
// moving. A tab cannot report a fault it cannot see. This is the daemon
// saying it instead.
func (s *session) timed(name string, work func()) {
	started := time.Now()
	work()
	if took := time.Since(started); took > loopSlipLimit {
		s.log.Warn("the session loop was held up",
			"work", name, "took", took.Round(10*time.Millisecond))
	}
}

// heard marks the tab as still there, and sinceHeard is how long ago that was.
// Both take the lock the held map uses: this is one timestamp written by the
// read loop and read by the session loop, and a second mutex for it would be a
// second thing to reason about.
func (s *session) heard() {
	s.mu.Lock()
	s.heardAt = time.Now()
	s.mu.Unlock()
}

func (s *session) sinceHeard() time.Duration {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.heardAt.IsZero() {
		return 0
	}
	return time.Since(s.heardAt)
}

func (s *session) send(ctx context.Context, e envelope) bool {
	b, err := json.Marshal(e)
	if err != nil {
		return true
	}
	wctx, cancel := context.WithTimeout(ctx, writeTimeout)
	defer cancel()
	if err := s.conn.Write(wctx, websocket.MessageText, b); err != nil {
		if !errors.Is(err, context.Canceled) {
			s.log.Debug("tab write failed", "err", err)
		}
		return false
	}
	return true
}
