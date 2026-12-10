package book

import (
	"sync"

	"github.com/efebzkurt/awansi/internal/domain"
)

// maxBuffered caps the pre-snapshot buffer.
//
// At 10 Hz this is roughly a minute and a half of events. If a snapshot has not arrived by then something is wrong with the
// REST side, and holding an unbounded buffer turns that into a memory leak
// instead of a visible failure.
const maxBuffered = 1000

// Snapshot is a REST order book snapshot.
type Snapshot struct {
	Symbol domain.Symbol
	ID     int64 // lastUpdateId, or the venue's equivalent
	Bids   []domain.Level
	Asks   []domain.Level
	AtMS   int64
}

// Maintainer keeps one symbol's book in step with the venue, and asks for a new
// snapshot whenever it cannot prove it is.
//
// Safe for concurrent use: the websocket goroutine calls Apply while the server
// goroutine reads Depth.
type Maintainer struct {
	mu   sync.RWMutex
	book *Book
	seq  Sequencer

	buffered []domain.BookDelta
	needSnap bool

	resyncs int
	applied int
	skipped int
	dropped int
}

func NewMaintainer(sym domain.Symbol, seq Sequencer) *Maintainer {
	return &Maintainer{
		book:     NewBook(sym),
		seq:      seq,
		needSnap: true,
	}
}

// NeedsSnapshot reports whether the caller should fetch a REST snapshot. It is
// true at startup and becomes true again whenever the chain breaks.
func (m *Maintainer) NeedsSnapshot() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.needSnap
}

// ApplySnapshot installs a snapshot and replays whatever was buffered while it
// was being fetched.
//
// Replay is the point. Without it, every event that occurred during the REST
// round trip is lost, and the book is wrong by exactly the updates that happened
// while we were asking what the book was.
func (m *Maintainer) ApplySnapshot(s Snapshot) {
	m.mu.Lock()
	defer m.mu.Unlock()

	m.book.Clear()
	m.book.clearBands()
	m.book.apply(domain.BookDelta{Bids: s.Bids, Asks: s.Asks, AtMS: s.AtMS})
	m.seq.Reset(s.ID)
	m.needSnap = false

	pending := m.buffered
	m.buffered = nil
	for _, d := range pending {
		if m.applyLocked(d) == Resync {
			// The buffer could not bridge to this snapshot. Stop replaying;
			// applyLocked has already asked for another one.
			return
		}
	}
}

// Apply feeds one delta from the websocket.
func (m *Maintainer) Apply(d domain.BookDelta) Decision {
	m.mu.Lock()
	defer m.mu.Unlock()
	return m.applyLocked(d)
}

func (m *Maintainer) applyLocked(d domain.BookDelta) Decision {
	// A rounded book is held beside the exact one and sequences nothing.
	if d.Band > 0 {
		m.book.setBand(d)
		m.applied++
		return Apply
	}

	if d.Snapshot {
		// A venue that pushes snapshots over the socket delivers them through
		// the same path rather than through REST.
		m.book.Clear()
		m.book.apply(d)
		m.seq.Reset(seqIDOf(d))
		m.needSnap = false
		m.applied++
		return Apply
	}

	switch dec := m.seq.Decide(d); dec {
	case Apply:
		m.book.apply(d)
		m.applied++
		return Apply
	case Skip:
		m.skipped++
		return Skip
	case Buffer:
		if len(m.buffered) >= maxBuffered {
			// Drop the oldest rather than the newest: the newest are the ones a
			// snapshot will need to bridge onto.
			m.buffered = m.buffered[1:]
			m.dropped++
		}
		m.buffered = append(m.buffered, d)
		return Buffer
	default:
		m.resyncs++
		m.needSnap = true
		m.book.Clear()
		m.book.clearBands()
		// Start buffering again from this delta, so the next snapshot has
		// something to bridge onto.
		m.buffered = append(m.buffered[:0], d)
		return Resync
	}
}

// seqIDOf picks whichever sequence number the venue populated.
func seqIDOf(d domain.BookDelta) int64 {
	if d.Seq != 0 {
		return d.Seq
	}
	return d.FinalID
}

// Ready reports whether the book can be shown or traded against.
func (m *Maintainer) Ready() bool {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return !m.needSnap && m.seq.Synced() && !m.book.Crossed()
}

func (m *Maintainer) Depth(n int) (bids, asks []domain.Level) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.book.Depth(n)
}

// DepthWithin is Depth bounded by a span of price rather than by a count. See
// Book.DepthWithin for why a ladder needs the difference.
func (m *Maintainer) DepthWithin(reach float64, n int) (bids, asks []domain.Level) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.book.DepthWithin(reach, n)
}

func (m *Maintainer) Best() (bid, ask domain.Level) {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return m.book.Best()
}

type Stats struct {
	Applied  int  `json:"applied"`
	Skipped  int  `json:"skipped"`
	Resyncs  int  `json:"resyncs"`
	Dropped  int  `json:"dropped"`
	Buffered int  `json:"buffered"`
	Ready    bool `json:"ready"`
	Crossed  bool `json:"crossed"`
}

func (m *Maintainer) Stats() Stats {
	m.mu.RLock()
	defer m.mu.RUnlock()
	return Stats{
		Applied: m.applied, Skipped: m.skipped, Resyncs: m.resyncs,
		Dropped: m.dropped, Buffered: len(m.buffered),
		Ready:   !m.needSnap && m.seq.Synced() && !m.book.Crossed(),
		Crossed: m.book.Crossed(),
	}
}
