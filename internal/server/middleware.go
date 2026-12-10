package server

import (
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
)

// withLocalHost answers only requests addressed to this machine by a loopback
// name.
//
// The terminal has no sign-in: being able to reach it is being its owner. A
// page on another site cannot call it across origins (requireSameOrigin and
// the websocket's origin list see to that), but a page can be made to reach it
// as its own origin by DNS rebinding, a hostile name that resolves to
// 127.0.0.1. Such a request is same-origin to the browser, and the websocket
// library accepts an Origin whose host equals the Host header. What gives it
// away is that Host header, which carries the hostile name rather than a
// loopback one, so anything else is refused before it reaches a route.
func (s *Server) withLocalHost(c *gin.Context) {
	if s.auth == nil {
		return
	}
	if !loopbackHost(c.Request.Host) {
		writeErr(c.Writer, http.StatusForbidden, "this terminal only answers on localhost")
		c.Abort()
	}
}

// loopbackHost is whether a Host header names this machine by a loopback
// name or address, with or without a port.
func loopbackHost(host string) bool {
	h := host
	if hh, _, err := net.SplitHostPort(host); err == nil {
		h = hh
	}
	h = strings.TrimSuffix(strings.TrimPrefix(h, "["), "]")
	if strings.EqualFold(h, "localhost") {
		return true
	}
	ip := net.ParseIP(h)
	return ip != nil && ip.IsLoopback()
}

// requireSameOrigin gates every state-changing request.
//
// A page on another site can send a request to localhost, and with no sign-in
// in front of the order routes, nothing but this would stop it. A browser
// names the page a request came from in Origin on every cross-origin write, so
// a write from anywhere but the terminal's own pages is refused here. A
// request with no Origin at all is not a browser's cross-site one: it is a
// program on this machine, which can reach the daemon anyway.
func (s *Server) requireSameOrigin(c *gin.Context) {
	if s.auth == nil || isSafeMethod(c.Request.Method) {
		return
	}
	if origin := c.GetHeader("Origin"); origin != "" && !s.originAllowed(origin) {
		writeErr(c.Writer, http.StatusForbidden, "cross-origin request refused")
		c.Abort()
		return
	}
	if c.GetHeader("Sec-Fetch-Site") == "cross-site" {
		writeErr(c.Writer, http.StatusForbidden, "cross-site request refused")
		c.Abort()
	}
}

func isSafeMethod(m string) bool {
	return m == http.MethodGet || m == http.MethodHead || m == http.MethodOptions
}

func (s *Server) originAllowed(origin string) bool {
	if s.auth == nil {
		return true
	}
	for _, o := range s.auth.Origins {
		if strings.EqualFold(o, origin) {
			return true
		}
	}
	return false
}

// withSecurityHeaders sets the headers that cost nothing and close whole
// classes of attack.
func (s *Server) withSecurityHeaders(c *gin.Context) {
	{
		h := c.Writer.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "same-origin")
		// Coin logos are proxied through /api/coin-icon, see buildCSP.
		//
		// frame-ancestors 'none' is the one that matters most: a terminal that
		// can be framed can be clickjacked, and the thing being clicked sends
		// orders.
		h.Set("Content-Security-Policy", s.csp)
	}
}

// withLog writes one line per request.
//
// A trading service with no access log cannot answer the only question that
// matters after an incident: what was asked for, by whom, and what did it
// answer. The order path logs its own detail as well; this is the record that
// exists for everything else.
//
// The token is never logged, and neither is the query string on paths that
// could carry one. What goes in is the method, the path, the status, how long
// it took, the account id where there is one, and the client address as the
// proxy reported it.
func (s *Server) withLog(c *gin.Context) {
	r := c.Request
	// The websocket is one request that lasts as long as the tab. Its lifecycle
	// is already logged where it belongs, on the session, and wrapping it
	// here would only report a connection that closed hours later.
	if r.URL.Path == "/ws" {
		return
	}

	start := time.Now()
	c.Next()

	// gin's own writer remembers the status, which is what statusRecorder was
	// for. It went with this, and so did the Hijack and Flush forwarding it
	// carried, gin's writer implements both.
	status := c.Writer.Status()
	took := time.Since(start)
	args := []any{
		"method", r.Method, "path", r.URL.Path,
		"status", status, "ms", took.Milliseconds(),
		"addr", clientAddr(r),
	}
	// c.Request rather than r: withUser replaces it with one carrying the
	// account, and r was read before that happened.
	if u, ok := UserFrom(c.Request.Context()); ok {
		args = append(args, "user", u.ID)
	}
	// Anything that reached the exchange or moved a setting is worth a line at
	// info; the chart's own polling is not.
	if status >= http.StatusInternalServerError {
		s.log.Error("request", args...)
	} else if status >= http.StatusBadRequest || !isSafeMethod(r.Method) {
		s.log.Info("request", args...)
	} else {
		s.log.Debug("request", args...)
	}
}

// withPublicRate bounds the endpoints that reach an exchange on a cache miss.
//
// Keyed by address rather than by account, because these work signed out. The
// budget being protected is this daemon's own standing with the venues: their
// limits are per IP, and every user of this deployment shares one.
func (s *Server) withPublicRate(c *gin.Context) {
	r := c.Request
	if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/health" {
		return
	}
	if ok, retry := s.publicRate.Allow(clientAddr(r)); !ok {
		// Said here rather than left to withLog, which sits below this and
		// never sees a request that was turned back.
		s.log.Warn("rate limited", "addr", clientAddr(r), "path", r.URL.Path)
		c.Writer.Header().Set("Retry-After", strconv.Itoa(int(retry.Seconds())+1))
		writeErr(c.Writer, http.StatusTooManyRequests, "too many requests; slow down")
		c.Abort()
	}
}

// clientAddr is who the request came from, as far as this process can tell.
//
// X-Forwarded-For is read because the deployment shape is a reverse proxy in
// front of this daemon, where every RemoteAddr is the proxy's. It is a header
// and therefore forgeable, which is why nothing but rate limiting and logging
// reads it, no authority is ever derived from it.
func clientAddr(r *http.Request) string {
	if fwd := r.Header.Get("X-Forwarded-For"); fwd != "" {
		if first, _, ok := strings.Cut(fwd, ","); ok {
			return strings.TrimSpace(first)
		}
		return strings.TrimSpace(fwd)
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// withRecover keeps one bad request from taking the daemon down with it.
//
// A terminal holding live websockets for every open tab must not die because a
// handler dereferenced a nil on one request.
func (s *Server) withRecover(c *gin.Context) {
	defer func() {
		if v := recover(); v != nil {
			// http.ErrAbortHandler is how a handler says "stop, quietly".
			if v == http.ErrAbortHandler {
				panic(v)
			}
			r := c.Request
			s.log.Error("panic in handler", "method", r.Method, "path", r.URL.Path, "panic", v)
			writeErr(c.Writer, http.StatusInternalServerError, "internal error")
			c.Abort()
		}
	}()
	c.Next()
}
