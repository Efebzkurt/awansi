package localdb

import (
	"archive/tar"
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/ulikunitz/xz"
)

type entry struct {
	name, body, link string
	dir              bool
}

func txzOf(t *testing.T, entries ...entry) *bytes.Reader {
	t.Helper()
	var buf bytes.Buffer
	xw, err := xz.NewWriter(&buf)
	if err != nil {
		t.Fatal(err)
	}
	tw := tar.NewWriter(xw)
	for _, e := range entries {
		h := &tar.Header{Name: e.name, Mode: 0o755}
		switch {
		case e.dir:
			h.Typeflag = tar.TypeDir
		case e.link != "":
			h.Typeflag, h.Linkname = tar.TypeSymlink, e.link
		default:
			h.Typeflag, h.Size = tar.TypeReg, int64(len(e.body))
		}
		if err := tw.WriteHeader(h); err != nil {
			t.Fatal(err)
		}
		if h.Typeflag == tar.TypeReg {
			if _, err := tw.Write([]byte(e.body)); err != nil {
				t.Fatal(err)
			}
		}
	}
	if err := tw.Close(); err != nil {
		t.Fatal(err)
	}
	if err := xw.Close(); err != nil {
		t.Fatal(err)
	}
	return bytes.NewReader(buf.Bytes())
}

// The Linux and macOS builds name their libraries through links. Unpacked
// without them, Postgres there could not find libpq: the links are made,
// and resolve to the file they name.
func TestUnpackKeepsTheLibrariesLinks(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "pg")
	err := Unpack(txzOf(t,
		entry{name: "bin/", dir: true},
		entry{name: "bin/pg_ctl", body: "#!/bin/sh\n"},
		entry{name: "lib/libpq.so.5.16", body: "the library"},
		entry{name: "lib/libpq.so", link: "libpq.so.5.16"},
	), dir)
	if err != nil {
		if strings.Contains(err.Error(), "privilege") {
			t.Skip("this Windows account cannot make symlinks")
		}
		t.Fatal(err)
	}
	got, err := os.ReadFile(filepath.Join(dir, "lib", "libpq.so"))
	if err != nil || string(got) != "the library" {
		t.Fatalf("the link does not reach its library: %q %v", got, err)
	}
}

// A link out of the folder, or to an absolute path, is refused, and the
// folder is not left half written.
func TestUnpackRefusesALinkOutOfTheFolder(t *testing.T) {
	for _, link := range []string{"../../outside", "/etc/passwd"} {
		dir := filepath.Join(t.TempDir(), "pg")
		err := Unpack(txzOf(t,
			entry{name: "bin/pg_ctl", body: "x"},
			entry{name: "lib/evil", link: link},
		), dir)
		if err == nil {
			t.Fatalf("a link to %s was unpacked", link)
		}
		if _, err := os.Stat(dir); !os.IsNotExist(err) {
			t.Fatalf("a refused unpack left %s behind", dir)
		}
	}
}
