package exchange

import "context"

// backgroundKey marks a context whose reads can wait.
type backgroundKey struct{}

// Background marks a read nobody is waiting on, such as a feed refreshing its
// forming bars, so a venue that shares a request budget can let the reads a
// person is waiting on go first. On Hyperliquid opening three charts reseeded
// seven intervals each at once, and the chart being looked at waited seventy
// seconds behind them.
func Background(ctx context.Context) context.Context {
	return context.WithValue(ctx, backgroundKey{}, true)
}

// IsBackground reports whether ctx was marked by Background.
func IsBackground(ctx context.Context) bool {
	v, _ := ctx.Value(backgroundKey{}).(bool)
	return v
}
