package store

import (
	"context"
	"testing"

	"github.com/google/uuid"
)

// The two things SaveWorkspace refuses before it reaches the database.
//
// Both are checked here rather than trusted to the column: a workspace is a
// document the browser writes unattended, and the failure modes are a client
// loop filling the row with megabytes and a half-written body that would land
// in a JSONB column as an error from the driver rather than as a clear one.
func TestSaveWorkspaceRefusesOversizeAndNonJSON(t *testing.T) {
	s := &Store{}
	id := uuid.New()

	big := make([]byte, MaxWorkspace+1)
	for i := range big {
		big[i] = ' '
	}
	if err := s.SaveWorkspace(context.Background(), id, big); err == nil {
		t.Error("a document over the limit was accepted")
	}

	if err := s.SaveWorkspace(context.Background(), id, []byte(`{"layout":`)); err == nil {
		t.Error("a half-written document was accepted")
	}
}
