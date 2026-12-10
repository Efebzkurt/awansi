package wsconn

import (
	"context"

	"github.com/coder/websocket"
)

// Link is one session's way to the venue: frames in, frames out.
//
// A real websocket by default. It is an interface because one venue cannot
// afford a socket per stream: Hyperliquid allows an IP ten connections, and a
// terminal opening a socket per chart would be out of them by the eleventh
// pane. That venue hands each Conn a link onto a connection it shares, see
// internal/exchange/hyperliquid, and everything this package promises about
// reconnects, gaps and age holds the same way over either.
type Link interface {
	// Read blocks for the next frame. An error ends the session; the Conn
	// marks a gap and dials again.
	Read(ctx context.Context) ([]byte, error)
	Write(ctx context.Context, payload []byte) error
	// Close ends the link. Called once, when the session is over.
	Close()
}

// Dialer opens a Link to url.
type Dialer func(ctx context.Context, url string, readLimit int64) (Link, error)

// DialWebsocket is the default: a websocket of the link's own.
func DialWebsocket(ctx context.Context, url string, readLimit int64) (Link, error) {
	ws, _, err := websocket.Dial(ctx, url, nil)
	if err != nil {
		return nil, err
	}
	ws.SetReadLimit(readLimit)
	return wsLink{ws}, nil
}

type wsLink struct{ ws *websocket.Conn }

func (l wsLink) Read(ctx context.Context) ([]byte, error) {
	_, raw, err := l.ws.Read(ctx)
	return raw, err
}

func (l wsLink) Write(ctx context.Context, payload []byte) error {
	return l.ws.Write(ctx, websocket.MessageText, payload)
}

func (l wsLink) Close() { _ = l.ws.CloseNow() }
