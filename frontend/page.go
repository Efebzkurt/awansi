//go:build desktop

// Package frontend carries the built terminal page inside a Go binary, for
// the desktop app, which ships as one file with no dist folder beside it.
//
// The page is only there in a build tagged desktop, after
// `npm --prefix frontend run build` has written dist/. Every other build,
// the tests and awansid among them, compiles the stub in page_none.go and
// needs no frontend build at all.
package frontend

import (
	"embed"
	"io/fs"
)

//go:embed dist
var dist embed.FS

// Page is the built page, rooted at dist so index.html is at its top.
func Page() (fs.FS, error) {
	return fs.Sub(dist, "dist")
}
