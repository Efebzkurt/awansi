package trader

import (
	"encoding/json"
	"fmt"
	"regexp"
	"strings"

	"github.com/efebzkurt/awansi/internal/domain"
)

// venueRefusal is a failed order call read down to the venue's own sentence.
//
// Unwrap keeps the original, so errors.Is still sees through it. Only what is
// shown changes.
type venueRefusal struct {
	msg string
	err error
}

func (e venueRefusal) Error() string { return e.msg }
func (e venueRefusal) Unwrap() error { return e.err }

// refused wraps a failed order call for the person who sent it.
//
// A refusal arrives as the venue's name followed by its raw reply, so without
// this what reached the ticket was the whole JSON answer. The sentence is the
// part a person can act on. Anything without one, a timeout above all, is wrapped as it came, because "did not answer" is what
// tells the order path the order may have landed.
func refused(v domain.Venue, doing string, err error) error {
	if said := venueSaid(err); said != "" {
		return venueRefusal{msg: fmt.Sprintf("%s: %s", v, said), err: err}
	}
	return fmt.Errorf("%s: %s: %w", v, doing, err)
}

// venueSaid is the sentence inside a venue's error reply, or "" when there is
// none to find.
func venueSaid(err error) string {
	if err == nil {
		return ""
	}
	text := err.Error()
	open := strings.IndexByte(text, '{')
	shut := strings.LastIndexByte(text, '}')
	if open < 0 || shut < open {
		return ""
	}
	var body map[string]any
	if json.Unmarshal([]byte(text[open:shut+1]), &body) != nil {
		return ""
	}
	if said := hyperliquidSaid(body); said != "" {
		return said
	}
	return rejectReason(body)
}

// hyperliquidSaid finds the sentence in Hyperliquid's two shapes of no.
//
// A refused request is {"status":"err","response":"<sentence>"}. A request the
// venue took and an order in it refused is a success carrying the refusal
// inside, {"status":"ok","response":{"data":{"statuses":[{"error":"..."}]}}},
// which is how "Order must have minimum value of $10" arrives.
func hyperliquidSaid(body map[string]any) string {
	if body["status"] == "err" {
		if s, ok := body["response"].(string); ok {
			return strings.TrimSpace(s)
		}
	}
	data := asMap(asMap(body["response"])["data"])
	list, _ := data["statuses"].([]any)
	for _, st := range list {
		if s, ok := asMap(st)["error"].(string); ok && s != "" {
			return hlPlain(s)
		}
	}
	return ""
}

var (
	hlAssetTail  = regexp.MustCompile(`\s*asset=\d+\s*$`)
	hlMinimumSay = regexp.MustCompile(`(?i)minimum value of \$(\d+(?:\.\d+)?)`)
)

// hlPlain is Hyperliquid's refusal of one order as a person reads it. The
// venue tacks its own asset number on the end, which means nothing here, and
// its minimum is said once in words: a small account meets it on every
// partial close, and "minimum value of $10. asset=25" is where it met it.
func hlPlain(s string) string {
	s = strings.TrimSpace(hlAssetTail.ReplaceAllString(s, ""))
	if m := hlMinimumSay.FindStringSubmatch(s); m != nil {
		return "the smallest order Hyperliquid takes is worth $" + m[1] + ", and this one is worth less"
	}
	return s
}
