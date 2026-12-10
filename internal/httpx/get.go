// Package httpx is the one JSON round trip the venue adapters share: send a
// prepared request, cap what is read back, and name the venue in every error.
//
// Three near-identical copies of this existed before it did, and the third one
// was the one that would eventually forget the body cap or drop the venue's
// error message. Neither of those is a detail: an unbounded read is a memory
// exhaustion waiting for a bad response, and a discarded body turns "429" into
// a mystery instead of naming which rate limit was hit.
package httpx

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
)

// maxBody bounds one response. A venue's listing can be a few megabytes, so
// the cap is generous; what it prevents is a truncated or hostile response
// reading forever.
const maxBody = 32 << 20

// DoJSON sends a prepared request and decodes the answer under the cap.
//
// venue names the caller in errors, so a failure says which exchange refused
// rather than only which path.
//
// Here because a caller that needs one header or a POST body should not have
// to bring its own copy of the body cap and the error shape, which is the
// same reason this package exists at all. Hyperliquid is the caller that
// needed it: every read it serves is a POST to /info, and every signed action
// a POST to /exchange.
func DoJSON(c *http.Client, req *http.Request, out any, venue string) error {
	req.Header.Set("Accept", "application/json")

	resp, err := c.Do(req)
	if err != nil {
		return fmt.Errorf("%s: %w", venue, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(io.LimitReader(resp.Body, maxBody))
	if err != nil {
		return fmt.Errorf("%s: reading the response: %w", venue, err)
	}
	if resp.StatusCode != http.StatusOK {
		// The body carries the venue's own code and message. Surfacing it is
		// the difference between "429" and knowing which weight limit was hit.
		return fmt.Errorf("%s %s: %s", venue, resp.Status, Truncate(string(body), 300))
	}
	if err := json.Unmarshal(body, out); err != nil {
		return fmt.Errorf("%s: decoding the response: %w", venue, err)
	}
	return nil
}

func Truncate(s string, n int) string {
	if len(s) <= n {
		return s
	}
	return s[:n] + "..."
}
