package server

import (
	"context"
	"time"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// accountFlush is how often what the daemon has to say about an account goes
// out. Only notices now, see stageAccount, and a notice is not urgent to the
// millisecond.
const accountFlush = 500 * time.Millisecond

type acctHold struct {
	venue   domain.Venue
	acct    *account.Account
	release func()
	stop    func()
}

// attachAccounts brings this tab's private streams in line with what the user
// has connected: it subscribes to the venues that are missing and drops the
// ones that are gone.
//
// Every venue, not just the selected one. The header shows a total across all
// of them, and a total assembled from one live venue and two stale caches is
// the kind of number that is wrong in a way nobody notices.
//
// Reconciling rather than attaching once is what makes connecting a key visible
// without a reload. A socket outlives the moment it opened by hours, and the
// credential list underneath it changes: the first key somebody adds is added
// while the tab is already open, and until this ran again the tab was still
// subscribed to the nothing that was there when it connected. Calling it twice
// is therefore normal and has to cost nothing, which is why the venues already
// held are left strictly alone, re-acquiring one would tear down a working
// stream to build the same stream again.
func (s *session) attachAccounts(ctx context.Context) {
	if s.srv.auth == nil || !s.authed {
		return
	}

	creds, err := s.srv.auth.Store.Credentials(ctx, s.user.ID)
	if err != nil {
		s.log.Warn("listing credentials for a session", "err", err)
		return
	}

	want := attachable(creds)

	// Anything held that is no longer wanted, a key disconnected here or in
	// another tab, goes first, so a venue that was removed and added again
	// inside one interval does not end up subscribed twice.
	s.mu.Lock()
	held := make(map[domain.Venue]bool, len(s.accounts))
	keep := make([]*acctHold, 0, len(s.accounts))
	var drop []*acctHold
	for _, h := range s.accounts {
		// Held and still the account being served. One dropped since, because
		// the key was saved again over it, is let go of and acquired afresh
		// below, or the tab would go on reading an account that has stopped.
		live := h.acct == nil ||
			s.srv.auth.Hub.Serving(account.Key{UserID: s.user.ID, Venue: h.venue}, h.acct)
		if want[h.venue] && live {
			held[h.venue] = true
			keep = append(keep, h)
			continue
		}
		drop = append(drop, h)
	}
	s.accounts = keep
	s.mu.Unlock()

	for _, h := range drop {
		h.stop()
		h.release()
	}

	for _, c := range creds {
		if !want[c.Venue] || held[c.Venue] {
			continue
		}
		acct, release, err := s.srv.auth.Hub.Acquire(account.Key{UserID: s.user.ID, Venue: c.Venue})
		if err != nil {
			// One venue failing must not cost the user the other two. The tab
			// is told, and the rest of the terminal carries on.
			s.log.Warn("attaching an account", "venue", c.Venue, "err", err)
			s.send(ctx, envelope{T: "account", Venue: c.Venue,
				Account: &domain.StreamState{Venue: c.Venue, Note: err.Error()}})
			continue
		}

		ch, stop := acct.Subscribe(512)
		s.mu.Lock()
		s.accounts = append(s.accounts, &acctHold{venue: c.Venue, acct: acct, release: release, stop: stop})
		s.mu.Unlock()

		// Where the tab reads the account itself. The daemon holds no socket
		// for it: Hyperliquid limits one IP to ten streamed accounts, and the
		// browser's own IP has ten of its own. See domain.AccountSource.
		//
		// Except where the daemon reads the account for the tab: then it is
		// sent as it stands, and everything after as it happens. See
		// session_relay.go.
		if relays(acct) {
			s.pushAccountSnapshot(ctx, acct.Snapshot())
		} else {
			s.sendSource(ctx, c.Venue, acct)
		}

		go func() {
			for e := range ch {
				select {
				case s.acctEvents <- e:
				case <-ctx.Done():
					return
				default:
					// The tab is behind. Account events matter more than
					// candles, so this is logged rather than passed over in
					// silence; the next snapshot repairs the display.
					s.log.Warn("a tab dropped an account event", "venue", e.Venue, "kind", e.Kind)
				}
			}
		}()
	}
}

// sendSource tells the tab where to read one account from. A venue that cannot
// say is told as a note on the account, the same as an attach that failed.
func (s *session) sendSource(ctx context.Context, venue domain.Venue, acct *account.Account) {
	sctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	src, err := acct.Trader().AccountSource(sctx)
	if err != nil {
		s.log.Warn("an account's source", "venue", venue, "err", err)
		s.send(ctx, envelope{T: "account", Venue: venue,
			Account: &domain.StreamState{Venue: venue, Stale: true, Note: err.Error()}})
		return
	}
	s.send(ctx, envelope{T: "account_source", Venue: venue, Source: &src})
}

// stageAccount turns what the daemon says about an account into a frame.
//
// Notices alone. Everything else an account says, its balance, positions,
// orders and fills, the tab reads from the venue itself, and a second copy
// from here would race it: a pass that read the account a minute ago drawing
// over what the venue said a second ago. A notice is the daemon's own news,
// something it did on the account's behalf or could not do, that no venue
// socket carries.
func (s *session) stageAccount(e domain.AccountEvent) {
	if e.Kind != domain.AccountNotice && s.relayed(e.Venue) {
		s.stageRelayed(e)
		return
	}
	if e.Kind != domain.AccountNotice || e.Notice == nil {
		return
	}
	n := *e.Notice
	s.mu.Lock()
	s.acctOut = append(s.acctOut, envelope{
		T: "notice", Venue: e.Venue, Symbol: n.Symbol, Notice: &n})
	s.mu.Unlock()
}

// flushAccount sends what has been staged since the last tick.
func (s *session) flushAccount(ctx context.Context) bool {
	s.mu.Lock()
	out := s.acctOut
	s.acctOut = nil
	s.mu.Unlock()
	for _, e := range out {
		if !s.send(ctx, e) {
			return false
		}
	}
	return true
}

// releaseAccounts drops this tab's hold on every private connection.
func (s *session) releaseAccounts() {
	s.mu.Lock()
	holds := s.accounts
	s.accounts = nil
	s.mu.Unlock()

	for _, h := range holds {
		h.stop()
		h.release()
	}
}

// recheckAuth confirms the session is still valid.
//
// A websocket outlives the request that opened it, so a session that expires,
// or is signed out in another tab, leaves a socket still attached to an
// account. The socket is not closed for it: a dropped socket looks like a
// network fault and the tab would spin on its reconnect timer. Instead it is
// told, and downgraded to public market data, which is what it would show a
// signed-out visitor anyway.
func (s *session) recheckAuth(ctx context.Context) {
	if s.srv.auth == nil || !s.authed {
		return
	}
	u, err := s.srv.auth.Store.User(ctx, s.user.ID)
	if err == nil {
		s.mu.Lock()
		s.user = u
		s.mu.Unlock()

		// The same minute tick reconciles the private streams. A key connected
		// in another tab, or one the exchange stopped accepting, changes
		// what this socket should be carrying, and this is the only place that
		// notices without being told.
		s.attachAccounts(ctx)
		return
	}

	s.log.Info("session no longer valid, downgrading the socket to public data")
	s.releaseAccounts()
	s.mu.Lock()
	s.authed = false
	s.mu.Unlock()
	s.send(ctx, envelope{T: "auth", Auth: &wireAuth{Authed: false}})
}

// attachable is the venues a session holds an account for: a working key, on a
// venue this daemon serves. A key left in the database for a venue it no longer
// trades is not an account to attach.
func attachable(creds []store.Credential) map[domain.Venue]bool {
	want := make(map[domain.Venue]bool, len(creds))
	for _, c := range creds {
		if c.Status == store.CredOK && c.Venue.Live() {
			want[c.Venue] = true
		}
	}
	return want
}
