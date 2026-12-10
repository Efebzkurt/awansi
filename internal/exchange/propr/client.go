package propr

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

const (
	// APIBase is the REST host, WSURL the socket. Both take the key in an
	// X-API-Key header, which is why a browser cannot read the account itself.
	APIBase = "https://api.propr.xyz/v1"
	WSURL   = "wss://api.propr.xyz/ws"

	// callTimeout bounds one request. Propr answered every probe in well under
	// a second.
	callTimeout = 12 * time.Second
)

// client is Propr's REST API for one key.
type client struct {
	base string
	key  string
	http *http.Client
}

func newClient(base, key string) *client {
	return &client{base: strings.TrimRight(base, "/"), key: key, http: &http.Client{Timeout: callTimeout}}
}

// apiError is what Propr said when it refused. Code is its own number
// ("13450"), Message its slug ("exchange_asset_not_found").
type apiError struct {
	Status  int
	Code    int
	Message string
}

func (e *apiError) Error() string {
	switch e.Status {
	case http.StatusUnauthorized, http.StatusForbidden:
		// Worded so account/credhealth reads it as a key problem.
		return fmt.Sprintf("propr: unauthorized, the API key was refused (%d %s)", e.Status, e.Message)
	case http.StatusTooManyRequests:
		return "propr: rate limited, too many requests this minute"
	}
	if e.Code != 0 {
		return fmt.Sprintf("propr: %s (%d)", strings.ReplaceAll(e.Message, "_", " "), e.Code)
	}
	return fmt.Sprintf("propr: %d %s", e.Status, e.Message)
}

// Codes worth telling apart, from the docs and from probing.
const (
	codeAssetNotFound   = 13450
	codeIdempotency     = 13084 // the intentId was used already
	codeStatusInvalid   = 13092 // cancelling an order that is no longer live
	codeConditionalNeed = 13056 // a stop with no position or group, per the docs
	codeNoPosition      = 13065 // what a stop entry actually gets (probed 2026-12-01)
)

func isCode(err error, code int) bool {
	var e *apiError
	return errors.As(err, &e) && e.Code == code
}

// do sends one request and decodes the answer into out, which may be nil.
//
// A request that times out says "did not answer", the words the order path
// reads as an unknown outcome rather than a refusal: the order may have been
// taken.
func (c *client) do(ctx context.Context, method, path string, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, c.base+path, rd)
	if err != nil {
		return err
	}
	req.Header.Set("X-API-Key", c.key)
	req.Header.Set("Accept", "application/json")
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := c.http.Do(req)
	if err != nil {
		if errors.Is(err, context.DeadlineExceeded) || isTimeout(err) {
			return fmt.Errorf("propr did not answer %s %s: %w", method, path, context.DeadlineExceeded)
		}
		return fmt.Errorf("propr: %s %s: %w", method, path, err)
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return fmt.Errorf("propr: reading %s %s: %w", method, path, err)
	}
	if resp.StatusCode >= 300 {
		e := &apiError{Status: resp.StatusCode}
		var w struct {
			Code    int    `json:"code"`
			Message string `json:"message"`
		}
		if json.Unmarshal(raw, &w) == nil {
			e.Code, e.Message = w.Code, w.Message
		}
		if e.Message == "" {
			e.Message = http.StatusText(resp.StatusCode)
		}
		return e
	}
	if out == nil || len(raw) == 0 {
		return nil
	}
	if err := json.Unmarshal(raw, out); err != nil {
		return fmt.Errorf("propr: reading %s %s: %w", method, path, err)
	}
	return nil
}

func isTimeout(err error) bool {
	var t interface{ Timeout() bool }
	return errors.As(err, &t) && t.Timeout()
}

// pageRows is the most rows Propr gives in one page: it answers a bigger
// limit with a bare 400 (probed 2026-12-01).
const (
	pageRows = 100
	pageSize = "100"
)

// page is the envelope every list comes in.
type page[T any] struct {
	Data  []T `json:"data"`
	Total int `json:"total"`
}
