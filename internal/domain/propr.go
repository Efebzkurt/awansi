package domain

import "sync/atomic"

// Propr is a prop firm whose accounts trade Hyperliquid's markets on Propr's
// own books: the money is the firm's, the prices are Hyperliquid's. Its key is
// a plain API key, and the daemon reads the account on the browser's behalf,
// because Propr's socket takes the key in a header a browser cannot set. See
// internal/exchange/propr and docs/venue-risks.md.
//
// On for a daemon with an account (--auth=local). Propr refuses several
// accounts trading from one IP, which a terminal on its owner's own machine,
// trading one account from that machine's address, never is.
const Propr Venue = "propr"

// proprOn is whether this daemon serves Propr at all. Set once at startup,
// before anything reads it.
var proprOn atomic.Bool

// EnablePropr makes Propr a live venue for the life of the process.
func EnablePropr() { proprOn.Store(true) }

// ProprOn reports whether EnablePropr was called.
func ProprOn() bool { return proprOn.Load() }
