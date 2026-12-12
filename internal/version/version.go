// Package version is the number this terminal answers with, shared by every
// binary that runs it: awansid and the desktop app say the same thing.
package version

import (
	_ "embed"
	"strings"
)

// number is bumped by hand.
//
// A file rather than a constant so that release tooling and the binary read
// the same digits, and beside this file because go:embed cannot reach out of
// its own package. Patch for a fix, minor for a feature, major when the
// terminal stops being the thing it was.
//
//go:embed VERSION
var number string

// release is what a release build stamps at link time:
//
//	-ldflags "-X github.com/efebzkurt/awansi/internal/version.release=1.0.0"
//
// Empty everywhere else, and that emptiness is the whole point: a binary built
// from a checkout says 1.0.0-dev, and a release says 1.0.0. Two terminals that
// look identical are then two terminals you can tell apart by looking at the
// corner of either.
var release = ""

// String is the two of those resolved.
func String() string {
	if r := strings.TrimSpace(release); r != "" {
		return r
	}
	return strings.TrimSpace(number) + "-dev"
}
