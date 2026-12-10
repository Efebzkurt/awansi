package account

import (
	"context"
	"strings"

	"github.com/efebzkurt/awansi/internal/store"
)

// isNotFound recognises a venue saying it has never heard of an order.
//
// The one answer that lets an order be declared finished without the venue
// listing it, so both places that need it come here: settleOrder, closing a row
// stuck in `submitting`, and confirmGone, confirming an order that has vanished
// from the listing.
//
// There were two of these, with different lists, and they disagreed: an order
// one knew was gone stayed on the chart for as long as the account was open.
// One list, because it is one question.
//
// Matched on the message, because what a venue says about an order is a
// sentence in its own words, and the phrases below are the ones that mean it
// has never heard of the order.
//
// Every phrase names an order. Bare "not found" and "does not exist" used to be
// here and are gone: a proxy answering 404, or a venue saying it has never heard
// of the *symbol*, would settle a live order on that evidence, and settling a
// live order is the failure this whole path exists to avoid.
func isNotFound(err error) bool {
	if err == nil {
		return false
	}
	msg := strings.ToLower(err.Error())

	// Hyperliquid's refusal of a cancel, which says three things at once: never placed, already cancelled,
	// or filled. The third is an order that very much existed, and settling it
	// as gone would record a fill as a cancel. It proves nothing either way.
	if strings.Contains(msg, "already canceled, or filled") {
		return false
	}

	for _, phrase := range []string{
		"order does not exist",
		"order not exists",
		"order not found",
		"no such order",
		"unknown order",
		"orderid is invalid",
	} {
		if strings.Contains(msg, phrase) {
			return true
		}
	}
	return false
}

// noteCredential records what the venue last said about this key.
//
// The column existed and nothing ever wrote to it, which meant a key revoked at
// the exchange stayed `ok` in the UI forever: the exchange list said connected,
// the header said a balance, and every order failed. A credential's health is
// something only its own signed requests can discover, which is why this lives
// here rather than anywhere with a nicer view of the world.
//
// Written only on a change. Reconciliation runs every thirty seconds and most
// of those are the same answer as last time.
func (a *Account) noteCredential(ctx context.Context, status, note string) {
	a.credMu.Lock()
	same := a.credStatus == status
	a.credStatus = status
	a.credMu.Unlock()
	if same {
		return
	}
	if err := a.store.SetCredentialStatus(ctx, a.key.UserID, a.key.Venue, status, note); err != nil {
		a.log.Warn("recording credential status", "err", err)
		return
	}
	if status == store.CredOK {
		a.log.Info("credential is working again")
		return
	}
	a.log.Error("credential rejected by the venue", "status", status, "note", note)
}

// credentialFailure recognises the venue refusing the key itself, as opposed to
// refusing one request.
//
// The distinction matters: a rate limit or a bad symbol is this request's
// problem, while a signature the venue will not accept is a state the user has
// to be told about, because nothing they do in the terminal will work until
// they reconnect the key.
func credentialFailure(err error) (string, bool) {
	if err == nil {
		return "", false
	}
	msg := strings.ToLower(err.Error())
	for _, phrase := range []string{
		"invalid api",
		"api key",
		"apikey",
		"signature",
		"unauthorized",
		"authentication",
		"permission",
		"forbidden",
		"ip address",
		"not whitelisted",
	} {
		if strings.Contains(msg, phrase) {
			return firstLine(err.Error()), true
		}
	}
	return "", false
}

func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		s = s[:i]
	}
	if len(s) > 240 {
		s = s[:240] + "..."
	}
	return s
}
