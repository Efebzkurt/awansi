// Package iconstore keeps fetched coin logos on disk, one file per asset.
package iconstore

import (
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Dir is a directory of logos named by asset, CoinGecko's image in whatever
// type it came as.
type Dir string

// Default is where fetched logos are kept.
//
// Under the user's cache directory rather than beside the binary: it is
// regenerable data that the OS is allowed to clear, which is exactly what a
// cache directory is for. Deleting it costs one refetch per coin.
func Default() Dir {
	base, err := os.UserCacheDir()
	if err != nil {
		// No cache directory is not a reason to fail. The icons simply get
		// fetched again next run.
		return Dir(filepath.Join(os.TempDir(), "awansid", "icons"))
	}
	return Dir(filepath.Join(base, "awansid", "icons"))
}

// exts are the types a logo is stored as, and the order a lookup tries.
var exts = map[string]string{
	"image/png":     ".png",
	"image/svg+xml": ".svg",
	"image/webp":    ".webp",
	"image/jpeg":    ".jpg",
	"image/gif":     ".gif",
}

// Lookup is the path of the kept logo for asset, if there is a non-empty one.
func (d Dir) Lookup(asset string) (string, bool) {
	for _, ext := range []string{".png", ".svg", ".webp", ".jpg", ".gif"} {
		p := filepath.Join(string(d), asset+ext)
		if st, err := os.Stat(p); err == nil && st.Size() > 0 {
			return p, true
		}
	}
	return "", false
}

// Put writes one logo into the cache and returns where it landed.
//
// Written to a temporary file and renamed, so two tabs asking for the same coin
// at the same moment cannot leave a half-written PNG behind for every later
// request to serve. The duplicate fetch is allowed; the corrupt file is not.
func (d Dir) Put(asset, contentType string, body []byte) (string, error) {
	ext, ok := exts[strings.ToLower(strings.TrimSpace(strings.Split(contentType, ";")[0]))]
	if !ok {
		return "", fmt.Errorf("unsupported icon type %q", contentType)
	}
	dir := string(d)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return "", err
	}
	final := filepath.Join(dir, asset+ext)
	tmp, err := os.CreateTemp(dir, asset+".*"+ext)
	if err != nil {
		return "", err
	}
	defer os.Remove(tmp.Name())
	if _, err := tmp.Write(body); err != nil {
		tmp.Close()
		return "", err
	}
	if err := tmp.Close(); err != nil {
		return "", err
	}
	if err := os.Rename(tmp.Name(), final); err != nil {
		return "", err
	}
	return final, nil
}
