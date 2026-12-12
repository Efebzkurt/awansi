package localdb

import (
	"archive/tar"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"

	"github.com/ulikunitz/xz"
)

// Unpack writes the binaries in a .txz to dir, unless dir already holds
// them. It unpacks to a folder beside dir and renames it into place, so an
// unpack cut short is never mistaken for a whole one.
func Unpack(txz io.Reader, dir string) error {
	if Unpacked(dir) {
		return nil
	}
	tmp := dir + ".part"
	if err := os.RemoveAll(tmp); err != nil {
		return err
	}
	if err := os.MkdirAll(tmp, 0o700); err != nil {
		return err
	}
	if err := untar(txz, tmp); err != nil {
		_ = os.RemoveAll(tmp)
		return fmt.Errorf("could not unpack the database: %w", err)
	}
	if err := os.RemoveAll(dir); err != nil {
		return err
	}
	return os.Rename(tmp, dir)
}

func untar(txz io.Reader, dir string) error {
	xr, err := xz.NewReader(txz)
	if err != nil {
		return err
	}
	tr := tar.NewReader(xr)
	for {
		h, err := tr.Next()
		if errors.Is(err, io.EOF) {
			return nil
		}
		if err != nil {
			return err
		}
		name := filepath.FromSlash(strings.TrimPrefix(h.Name, "./"))
		if name == "" || name == "." {
			continue
		}
		target := filepath.Join(dir, name)
		if !strings.HasPrefix(target, filepath.Clean(dir)+string(os.PathSeparator)) {
			return fmt.Errorf("%q would land outside the folder", h.Name)
		}
		switch h.Typeflag {
		case tar.TypeDir:
			if err := os.MkdirAll(target, 0o700); err != nil {
				return err
			}
		case tar.TypeReg:
			if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
				return err
			}
			f, err := os.OpenFile(target, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o700)
			if err != nil {
				return err
			}
			if _, err := io.Copy(f, tr); err != nil {
				f.Close()
				return err
			}
			if err := f.Close(); err != nil {
				return err
			}
		case tar.TypeSymlink:
			// The Linux and macOS builds name their libraries through links
			// (libpq.so to libpq.so.5.16); the Windows one has none. A link
			// is kept only if it is relative and resolves inside the folder.
			link := filepath.FromSlash(h.Linkname)
			if filepath.IsAbs(link) || strings.HasPrefix(h.Linkname, "/") {
				return fmt.Errorf("%q links to an absolute path", h.Name)
			}
			resolved := filepath.Join(filepath.Dir(target), link)
			if !strings.HasPrefix(resolved, filepath.Clean(dir)+string(os.PathSeparator)) {
				return fmt.Errorf("%q links outside the folder", h.Name)
			}
			if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
				return err
			}
			if err := os.Symlink(link, target); err != nil {
				return err
			}
		}
	}
}
