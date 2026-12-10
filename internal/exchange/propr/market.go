package propr

import (
	"sync"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/exchange/hyperliquid"
)

// Market is Hyperliquid's market data under Propr's name.
//
// Propr publishes no prices of its own: its accounts fill against
// Hyperliquid's book (probed: a market buy filled at Hyperliquid's best ask,
// the close at its best bid). So the chart, the book and the tape for a Propr
// account are Hyperliquid's, read through the same shared adapter, and only
// the venue each frame is stamped with differs. That is what lets the browser
// key everything by the selected venue without knowing Propr is special.
//
// Embedded rather than wrapped method by method, so the optional interfaces
// the feeds look for (a mark board, candle streaming, funding history) come
// with it. The shared socket counts subscriptions, so a market open under
// both names is one subscription upstream.
type Market struct {
	*hyperliquid.Market
}

func (Market) Venue() domain.Venue { return domain.Propr }

var (
	sharedOnce sync.Once
	shared     *Market
)

// Shared is the one Propr market this process serves, over Hyperliquid's.
func Shared() *Market {
	sharedOnce.Do(func() { shared = &Market{Market: hyperliquid.Shared()} })
	return shared
}
