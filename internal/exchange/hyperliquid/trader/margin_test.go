package trader

import (
	"errors"
	"strings"
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
)

// What the reader is told when the venue refuses.
//
// The venue's own sentence where it gave one, named for the direction it was
// asked to go, the way a refused leverage change reads. No code table: not one
// of this endpoint's refusals has been seen come back from the live exchange,
// and a translation keyed on a code nobody has watched arrive is the -4059 bug
// waiting to happen again. See docs/venue-risks.md.
func TestARefusedMarginChangeReadsInTheVenuesOwnWords(t *testing.T) {
	raw := errors.New(`hyperliquid {"status":"err","response":"Isolated balance insufficient."}`)

	off := positionMarginAnswer(domain.Hyperliquid, "BTCUSDC", -40, raw)
	if !strings.Contains(off.Error(), "Isolated balance insufficient.") {
		t.Errorf("refusal = %q, want the venue's sentence", off)
	}
	if !strings.Contains(off.Error(), "BTCUSDC") || strings.Contains(off.Error(), "{") {
		t.Errorf("refusal = %q, want the market named and the raw reply left out", off)
	}
	// Which way it was going, because "would not change the margin" does not
	// say whether the money was going in or coming out.
	if !strings.Contains(off.Error(), "take") {
		t.Errorf("refusal = %q, want it to say margin was being taken off", off)
	}
	add := positionMarginAnswer(domain.Hyperliquid, "BTCUSDC", 40, raw)
	if !strings.Contains(add.Error(), "add") {
		t.Errorf("refusal = %q, want it to say margin was being added", add)
	}

	// A timeout is not a refusal. Nothing is known about a margin change that
	// did not answer, and the caller reads this error to find that out.
	late := positionMarginAnswer(domain.Hyperliquid, "BTCUSDC", 40, ErrNoAnswer)
	if !errors.Is(late, ErrNoAnswer) {
		t.Errorf("a timeout lost its meaning: %v", late)
	}
	if positionMarginAnswer(domain.Hyperliquid, "BTCUSDC", 40, nil) != nil {
		t.Error("a margin change that worked was reported as a failure")
	}
}
