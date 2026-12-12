//go:build desktop

package frontend

import (
	"io/fs"
	"regexp"
	"testing"
)

// The page a desktop build carries is a whole build: index.html at the top,
// and every bundle it names inside the binary with it. A dist folder left
// half written by a failed build would otherwise ship as a blank window.
func TestTheEmbeddedPageIsWhole(t *testing.T) {
	page, err := Page()
	if err != nil {
		t.Fatal(err)
	}
	index, err := fs.ReadFile(page, "index.html")
	if err != nil {
		t.Fatalf("no index.html at the top of the page: %v", err)
	}
	named := regexp.MustCompile(`(?:src|href)="/(assets/[^"]+)"`).FindAllStringSubmatch(string(index), -1)
	if len(named) == 0 {
		t.Fatal("index.html names no bundle")
	}
	for _, m := range named {
		if _, err := fs.Stat(page, m[1]); err != nil {
			t.Errorf("index.html names %s, which is not in the binary", m[1])
		}
	}
}
