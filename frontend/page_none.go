//go:build !desktop

package frontend

import (
	"errors"
	"io/fs"
)

// Page is the built page; a build without the desktop tag carries none.
func Page() (fs.FS, error) {
	return nil, errors.New("this binary was built without the page: build with -tags desktop after npm --prefix frontend run build")
}
