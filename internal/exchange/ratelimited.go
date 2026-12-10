package exchange

import (
	"fmt"
	"time"

	"github.com/efebzkurt/awansi/internal/domain"
)

// RateLimited is what a venue client returns while the venue is refusing it.
//
// A distinct type because the right response to it is unlike the response to any
// other failure. A timeout or a 500 is worth retrying in a moment; a rate limit
// is the venue saying that retrying in a moment is the problem. A breached
// weight budget answers 429, and every user of this process shares that IP, so one component
// retrying through a ban is every chart on the box staying broken for longer.
//
// Until is when the venue said it would listen again, so a caller can hold off
// exactly that long rather than guessing, and say so rather than logging the
// same failure four times a second.
type RateLimited struct {
	Venue domain.Venue
	Path  string
	Until time.Time
}

func (e *RateLimited) Error() string {
	return fmt.Sprintf("%s %s: rate limited, not asking again until %s",
		e.Venue, e.Path, e.Until.UTC().Format(time.RFC3339))
}

// Wait is how long is left, or zero once it has passed.
func (e *RateLimited) Wait() time.Duration {
	if d := time.Until(e.Until); d > 0 {
		return d
	}
	return 0
}
