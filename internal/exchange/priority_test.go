package exchange

import (
	"context"
	"testing"
)

// A read marked as background says so to the venue adapter, and nothing else
// is marked by default.
func TestBackgroundIsCarriedOnTheContext(t *testing.T) {
	if IsBackground(context.Background()) {
		t.Error("a plain context reads as background")
	}
	if !IsBackground(Background(context.Background())) {
		t.Error("a background context does not read as one")
	}
}
