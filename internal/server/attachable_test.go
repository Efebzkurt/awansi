package server

import (
	"testing"

	"github.com/efebzkurt/awansi/internal/domain"
	"github.com/efebzkurt/awansi/internal/store"
)

// A key stored for a venue the daemon no longer serves was attached on every
// page load, and every attach failed with a warning in the log and a notice
// sent to the tab. Only working keys on served venues are attached.
func TestOnlyWorkingKeysOnServedVenuesAreAttached(t *testing.T) {
	got := attachable([]store.Credential{
		{Venue: domain.Hyperliquid, Status: store.CredOK},
		{Venue: "binance", Status: store.CredOK},
		{Venue: "other", Status: store.CredFailed},
	})
	if len(got) != 1 || !got[domain.Hyperliquid] {
		t.Errorf("attached %v, want hyperliquid alone", got)
	}
}
