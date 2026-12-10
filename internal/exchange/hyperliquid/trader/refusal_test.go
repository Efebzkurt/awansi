package trader

import (
	"errors"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

func TestVenueSaidReadsTheSentenceOutOfARejection(t *testing.T) {
	for _, c := range []struct{ raw, want string }{
		// Hyperliquid's two shapes of no, as the trader receives them.
		{`hyperliquid {"status":"ok","response":{"type":"order","data":{"statuses":[{"error":"Order must have minimum value of $10."}]}}}`,
			"the smallest order Hyperliquid takes is worth $10, and this one is worth less"},
		// As it arrived on the live venue, closing half of a $12 position: the
		// venue's asset number tacked on the end means nothing to anybody.
		{`hyperliquid {"status":"ok","response":{"type":"order","data":{"statuses":[{"error":"Order must have minimum value of $10. asset=25"}]}}}`,
			"the smallest order Hyperliquid takes is worth $10, and this one is worth less"},
		{`hyperliquid {"status":"ok","response":{"type":"order","data":{"statuses":[{"error":"Insufficient margin to place order. asset=25"}]}}}`,
			"Insufficient margin to place order."},
		{`hyperliquid {"status":"err","response":"User or API Wallet 0xabc does not exist."}`,
			"User or API Wallet 0xabc does not exist."},
		{"connection reset", ""},
		{ErrNoAnswer.Error(), ""},
	} {
		if got := venueSaid(errors.New(c.raw)); got != c.want {
			t.Errorf("venueSaid(%q) = %q, want %q", c.raw, got, c.want)
		}
	}
}

func TestRefusedShowsTheVenueWordsAndKeepsTheCause(t *testing.T) {
	raw := errors.New(`hyperliquid {"status":"err","response":"Insufficient margin to place order."}`)
	got := refused(domain.Hyperliquid, "placing the order", raw)
	if !strings.HasSuffix(got.Error(), ": Insufficient margin to place order.") {
		t.Errorf("refusal = %q, want the venue's sentence", got.Error())
	}
	if strings.Contains(got.Error(), "{") || strings.Contains(got.Error(), "status") {
		t.Errorf("the raw reply leaked into the sentence: %q", got.Error())
	}
	if !errors.Is(got, raw) {
		t.Error("the original error is no longer reachable")
	}

	// A timeout is not a rejection. The order path reads "did not answer" as an
	// order that may be resting, so it has to survive the wrap untouched.
	late := refused(domain.Hyperliquid, "placing the order", ErrNoAnswer)
	if !errors.Is(late, ErrNoAnswer) || !strings.Contains(late.Error(), "did not answer") {
		t.Errorf("a timeout lost its meaning: %v", late)
	}
}
