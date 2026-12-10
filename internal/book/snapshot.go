package book

import "github.com/efebzkurt/awansi/internal/domain"

// SnapshotSequencer is the rule for a venue that restates the book every time
// rather than sending changes to it, which is Hyperliquid.
//
// There is nothing to sequence. A full frame is marked Snapshot and Maintainer
// replaces the book with it before asking a sequencer anything. The other kind
// of frame is a Top, which restates the levels nearest the touch: it applies to
// a book that exists and waits for one that does not, because a top with no
// depth behind it is five levels pretending to be a book.
type SnapshotSequencer struct {
	synced bool
}

func (s *SnapshotSequencer) Reset(int64) { s.synced = true }

func (s *SnapshotSequencer) Synced() bool { return s.synced }

func (s *SnapshotSequencer) Decide(d domain.BookDelta) Decision {
	switch {
	case d.Snapshot:
		s.synced = true
		return Apply
	case d.Top && s.synced:
		return Apply
	default:
		return Buffer
	}
}
