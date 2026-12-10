// Package refusal is the one vocabulary the daemon's use cases say no in.
//
// A use case knows two things when it refuses: what is wrong, and what sort of
// wrong it is. It does not know which transport asked, so it names the sort
// as a Kind, and the server spells each Kind as a status at one place. The
// order path used to carry HTTP statuses directly, which tied every rule in it
// to the one transport that happened to call it.
package refusal

// Kind is what sort of no a refusal is, named for the reason rather than for
// the status code a transport would answer it with.
type Kind int

const (
	// Invalid is a request that cannot be honoured as asked: a size under the
	// venue's minimum, a stop on the wrong side, a venue with no key connected,
	// a key the venue will not accept.
	Invalid Kind = iota + 1
	// NotFound is an order, a position or a key that is not there.
	NotFound
	// Conflict is nothing wrong with the request and nothing refused by the
	// venue, only a state of the world that will not take it now: a stale
	// stream, a busy market, no live price.
	Conflict
	// Failed is this side failing to do its own part, such as recording an
	// order before it is sent or saving a key.
	Failed
	// Upstream is the venue refusing, or not answering.
	Upstream
)

// Error is a refusal: its reason, the sentence somebody will read, and
// whatever else the answer has to carry.
//
// Extra is for the refusals that say more than a sentence. A venue rejecting
// an order carries the order's fate and the client id it went out with, so a
// tab can reconcile without waiting for a reload; a key refused at preflight
// carries the checklist that refused it. The keys are written into the answer
// beside the sentence, as they are.
type Error struct {
	Kind  Kind
	Msg   string
	Extra map[string]any
}

func (e Error) Error() string { return e.Msg }

// New is a reason and a sentence, which is most of them.
func New(k Kind, msg string) error { return Error{Kind: k, Msg: msg} }
