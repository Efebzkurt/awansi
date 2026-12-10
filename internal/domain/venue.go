package domain

import "fmt"

// Venue is an exchange. The terminal is powered by one, Hyperliquid, and the
// type stays because every key, order and stream on the wire names its venue.
type Venue string

// Hyperliquid is an on-chain order book. Its account is a wallet address and
// its key is an agent wallet that address approved; see
// internal/exchange/hyperliquid and docs/venue-risks.md.
const Hyperliquid Venue = "hyperliquid"

// LiveVenues is the exchanges a user can chart, connect and trade. Propr is
// listed only on a daemon that serves it, and the server narrows it further to
// the accounts allowed it.
func LiveVenues() []Venue {
	if ProprOn() {
		return []Venue{Hyperliquid, Propr}
	}
	return []Venue{Hyperliquid}
}

// Live reports whether a venue is one this daemon serves.
func (v Venue) Live() bool { return v == Hyperliquid || (v == Propr && ProprOn()) }

// Valid is Live, and is what request handling gates on.
func (v Venue) Valid() bool { return v.Live() }

func ParseVenue(s string) (Venue, error) {
	v := Venue(s)
	if !v.Valid() {
		return "", fmt.Errorf("unknown venue %q", s)
	}
	return v, nil
}

// Symbol is this project's normalised instrument name: upper case, no
// separator, "BTCUSDC". A market on one of the venue's sub-exchanges carries
// the exchange's name and a colon in front, "XYZ:TSLAUSDC", because the same
// ticker can list on more than one. The adapter translates to whatever the
// venue calls it ("BTC", "xyz:TSLA" on Hyperliquid) at its own boundary, and
// the translation never leaks upward.
type Symbol string
