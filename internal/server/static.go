package server

import (
	"io/fs"
	"net/http"
	"path"
	"strings"
)

// staticHandler serves the built frontend from page: a directory on disk, or
// the copy the desktop app carries inside its binary.
//
// Two things a bare http.FileServer does not do:
//
//   - A path that is not a file falls back to index.html. The terminal is one
//     page with routes of its own, and a reload on one of them must land on
//     the page rather than a 404.
//   - Hashed assets are told they never change and index.html is told it always
//     does. Vite names bundles by content hash, so the only file that must be
//     revalidated is the one that names them, and if index.html is cached, a
//     new build is invisible until the browser's cache expires.
func staticHandler(page fs.FS) http.Handler {
	files := http.FileServerFS(page)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean("/" + r.URL.Path)

		// Anything under the hashed asset directory is immutable by
		// construction: a change to its content changes its name.
		if strings.HasPrefix(clean, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		}

		if clean == "/" || !fileExists(page, clean) {
			// The single page, revalidated every time. It is two kilobytes and
			// it names every other file in the build.
			w.Header().Set("Cache-Control", "no-cache")
			http.ServeFileFS(w, r, page, "index.html")
			return
		}
		files.ServeHTTP(w, r)
	})
}

// fileExists reports whether one URL path names a real file in page.
//
// The path has already been through path.Clean with a leading slash, so with
// the slash taken off it is a name fs.FS accepts, and one that cannot walk
// out of page: fs.ValidPath refuses "..". Directories answer false: a request
// for one should fall through to the page rather than serve a listing.
func fileExists(page fs.FS, urlPath string) bool {
	st, err := fs.Stat(page, strings.TrimPrefix(urlPath, "/"))
	return err == nil && !st.IsDir()
}
