package server

import (
	"context"
	"io"
	"log/slog"
	"testing"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/feed"
)

// The trades widget's market is held on the watchlist's board, and the one it
// leaves is held a little longer, so a reader going through the list does not
// subscribe and unsubscribe every market on the way. A tab that closes lets
// go at once.
func TestTheTapeLingersOnTheMarketItLeaves(t *testing.T) {
	old := tapeLinger
	tapeLinger = 40 * time.Millisecond
	defer func() { tapeLinger = old }()

	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	board := feed.NewBoard(socketlessMarket{}, quiet)
	s := &session{
		srv: New(nil, map[domain.Venue]*feed.Board{domain.Hyperliquid: board}, quiet),
		log: quiet,
	}
	ctx, cancel := context.WithCancel(context.Background())

	s.setTape(ctx, domain.Hyperliquid, "btcusdc")
	if !board.Holds("BTCUSDC") {
		t.Fatal("picking BTCUSDC did not hold it on the board")
	}

	s.setTape(ctx, domain.Hyperliquid, "ETHUSDC")
	if !board.Holds("ETHUSDC") || !board.Holds("BTCUSDC") {
		t.Fatal("moving to ETHUSDC let go of BTCUSDC at once, or did not hold ETHUSDC")
	}
	if !eventually(func() bool { return !board.Holds("BTCUSDC") }) {
		t.Fatal("BTCUSDC still held long after the widget left it")
	}
	if !board.Holds("ETHUSDC") {
		t.Fatal("ETHUSDC let go while the widget still shows it")
	}

	// The tab closes, with its read loop's context, and the market goes with
	// it straight away rather than after the linger.
	cancel()
	s.releaseAll()
	if board.Holds("ETHUSDC") {
		t.Error("ETHUSDC still held after the tab closed")
	}
}

// The market already shown, asked for again, takes no second hold, and is
// answered from the start: the tab cleared its list to ask. Told nothing, a
// page drawn again on the same socket sat on an empty list until the market
// next traded, found live on AAVEUSDC after a reload of the page's code.
func TestAskingForTheSameTapeMarketStartsItAgain(t *testing.T) {
	quiet := slog.New(slog.NewTextHandler(io.Discard, nil))
	board := feed.NewBoard(socketlessMarket{}, quiet)
	s := &session{
		srv: New(nil, map[domain.Venue]*feed.Board{domain.Hyperliquid: board}, quiet),
		log: quiet,
	}
	s.setTape(context.Background(), domain.Hyperliquid, "ETHUSDC")
	s.tapeSent = 41
	rel := s.tapeRel
	s.setTape(context.Background(), domain.Hyperliquid, "ETHUSDC")
	if s.tapeSent != 0 {
		t.Errorf("sent mark %d, want 0 so the tab is sent the whole tape again", s.tapeSent)
	}
	if s.tapeRel == nil || rel == nil {
		t.Fatal("no hold on the market")
	}
	s.releaseAll()
	if board.Holds("ETHUSDC") {
		t.Error("held twice: one release left it on the board")
	}
}

func eventually(ok func() bool) bool {
	deadline := time.Now().Add(2 * time.Second)
	for time.Now().Before(deadline) {
		if ok() {
			return true
		}
		time.Sleep(5 * time.Millisecond)
	}
	return false
}
