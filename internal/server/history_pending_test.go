package server

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/account"
	"github.com/efebzkurt/awansi/internal/domain"
)

// A newer read under way at the exchange is said on every history tab, the
// position history's included. It was left off that one, so the tab showed the
// archive as it stood when it opened and never asked again: the newest closed
// positions only appeared the second time the tab was looked at.
func TestHistoryAnswerSaysPendingOnEveryTab(t *testing.T) {
	trades := &account.HistoryPage[domain.TradeRecord]{}
	orders := &account.HistoryPage[domain.OrderRecord]{}
	positions := &account.HistoryPage[domain.PositionRecord]{}
	for _, page := range []any{trades, orders, positions} {
		historyAnswer(page, nil, true, false)
	}
	if !trades.Pending || !orders.Pending {
		t.Fatalf("trades pending %v, orders pending %v; want both true", trades.Pending, orders.Pending)
	}
	if !positions.Pending {
		t.Fatal("the position history was not told a newer read is under way")
	}
}
