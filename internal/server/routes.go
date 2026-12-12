// Every route this daemon serves, and the gate in front of each one.
//
// Its own file because of what it is: which group a route was registered in is
// the whole of what stands between a stranger and somebody's open position.
// routes_test.go is the other half of this, the same thirty
// patterns written out by hand, with a real request sent at each one.

package server

import (
	"io/fs"
	"net/http"

	"github.com/gin-gonic/gin"
)

// Handler is the daemon's whole HTTP surface. page is the built frontend to
// serve, from a directory or from inside the binary; nil serves none, and
// the Vite dev server draws the page instead.
func (s *Server) Handler(page fs.FS) http.Handler {
	// Release mode, and no trusted-proxy handling of gin's own. Both are about
	// what this process says and does rather than preference: debug mode prints
	// the whole route table to stdout at startup, and gin's ClientIP is not
	// used here, clientAddr in middleware.go reads X-Forwarded-For itself,
	// and says in its own comment why nothing derives authority from it.
	gin.SetMode(gin.ReleaseMode)
	r := gin.New()
	_ = r.SetTrustedProxies(nil)

	// Three defaults turned off or on to match what this daemon answered
	// before, because each of them is a visible change otherwise:
	//
	//   - A wrong method on a known path is 405, not 404. That is what
	//     net/http's ServeMux answers for a method-qualified pattern, and a
	//     404 there would tell a caller the route does not exist.
	//   - A trailing slash is not redirected. ServeMux 404s "/api/orders/"
	//     against a pattern for "/api/orders"; gin would answer 301 and send
	//     the browser round again.
	//   - Neither is a path gin thinks it can repair by changing its case.
	r.HandleMethodNotAllowed = true
	r.RedirectTrailingSlash = false
	r.RedirectFixedPath = false

	// Outermost first. Recovery wraps everything so a panic in any handler,
	// or in the middleware below it, is still answered. The loopback check
	// comes before anything can act, the websocket included; the user is
	// attached after the cheap checks.
	//
	// Logging is innermost, below the user, so a line can name the account it
	// was for. What that skips is requests refused before they get there, and
	// the rate limiter says so itself rather than passing them on.
	r.Use(s.withRecover, s.withLocalHost, s.withSecurityHeaders, s.withPublicRate, s.withUser, s.withLog)

	r.GET("/ws", s.handleWS)
	r.GET("/api/health", s.handleHealth)
	r.GET("/api/candles", s.handleCandles)
	r.GET("/api/funding-history", s.handleFundingHistory)
	r.GET("/api/symbols", s.handleSymbols)
	r.GET("/api/tickers", s.handleTickers)
	r.GET("/api/watchlist/seed", s.handleSeed)
	r.GET("/api/coin-icon/:base", s.handleIcon)

	// Who is calling. Answered whether or not accounts are configured, so the
	// frontend has one code path: it asks, and is told there is nobody.
	r.GET("/api/me", s.handleMe)

	// The account's routes exist only when the daemon was started with one.
	// Registering them against a nil Auth would give a 500 where a 404 is the
	// honest answer.
	if s.auth != nil {
		// Reads need an account; writes need an account and a same-origin
		// check. Groups rather than per-route wrapping, so a new route cannot
		// forget a gate by omission, it inherits whichever group it is added
		// to, and the only way to get it wrong is to add it to the wrong one.
		read := r.Group("", s.requireUser)
		write := r.Group("", s.requireUser, s.requireSameOrigin)

		read.GET("/api/exchanges", s.handleExchanges)
		write.POST("/api/exchanges", s.handleConnectExchange)
		// The owner must always be able to take their key back out.
		write.POST("/api/exchanges/:venue/verify", s.handleVerifyExchange)
		// Connecting Hyperliquid by wallet: an agent minted for the wallet to
		// approve, then the approval.
		write.POST("/api/exchanges/hyperliquid/agent", s.handleHyperliquidAgent)
		write.POST("/api/exchanges/hyperliquid/approve", s.handleHyperliquidApprove)
		write.DELETE("/api/exchanges/:venue", s.handleDisconnectExchange)
		// What the account has been worth and made, for the profile page.
		read.GET("/api/portfolio", s.handlePortfolio)
		write.POST("/api/venue", s.handleSelectVenue)

		// How the terminal is arranged, kept with the account.
		read.GET("/api/workspace", s.handleWorkspace)
		write.PUT("/api/workspace", s.handleSaveWorkspace)

		read.GET("/api/balances", s.handleBalances)
		read.GET("/api/leverage", s.handleLeverage)
		// How each market is margined, which is per market and so belongs
		// beside the leverage above it rather than in the account dialog.
		read.GET("/api/margin-types", s.handleMarginTypes)
		read.GET("/api/positions", s.handlePositions)
		read.GET("/api/orders", s.handleOrderHistory)
		read.GET("/api/orders/resting", s.handleRestingOrders)
		// A tab saying it saw orders end or fill on its own socket to the
		// venue, so the ledger follows and a filled entry gets its bracket.
		// Not an order, but it spends the venue's weight, so it is a write.
		write.POST("/api/account/:venue/observed", s.handleObserved)
		// The history tabs: the exchange's own records, archived. A record of
		// the account, read the same way the positions are.
		read.GET("/api/history/orders", s.handleOrderHistoryTab)
		read.GET("/api/history/trades", s.handleTradeHistory)
		read.GET("/api/history/positions", s.handlePositionHistory)
		read.GET("/api/history/positions/chart", s.handlePositionChart)

		// Every route below sends an order. Cancelling and closing send one as
		// surely as opening does, and the venue cannot tell them apart.
		write.POST("/api/orders", s.handlePlaceOrder)
		write.DELETE("/api/orders/:id", s.handleCancelOrder)
		// The levels on an order that has not filled.
		write.POST("/api/orders/:id/protect", s.handleProtectRestingOrder)
		// Moving or resizing an order that has not filled.
		write.PATCH("/api/orders/:id", s.handleAmendOrder)
		write.POST("/api/positions/:venue/:symbol/close", s.handleClosePosition)
		// Dragging a level on the chart lands here. It is an order like any
		// other, which is the whole point of it existing.
		write.POST("/api/positions/:venue/:symbol/protect", s.handleProtect)
		// Margin into or out of an isolated position. Not an order, and not a
		// setting either: it moves money behind a position that is already
		// open, and the liquidation price with it.
		write.POST("/api/positions/:venue/:symbol/margin", s.handleAdjustMargin)

		// The per-market settings. A signed write to the venue, so they sit
		// with the orders rather than with the reads.
		write.POST("/api/margin-type", s.handleMarginType)
		write.POST("/api/leverage", s.handleSetLeverage)

		// Propr, where this daemon serves it. See propr.go.
		s.proprRoutes(read, write)

		// The desktop app's way out to the user's browser. See desktop.go.
		if s.openURL != nil {
			write.POST("/api/desktop/open", s.handleOpenOutside)
		}
	}

	// The built frontend, when this daemon serves it rather than Vite.
	if page != nil {
		r.NoRoute(gin.WrapH(staticHandler(page)))
	}

	return r
}
