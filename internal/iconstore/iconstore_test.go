package iconstore

import (
	"os"
	"path/filepath"
	"testing"
)

func TestPutThenLookupFindsTheFile(t *testing.T) {
	d := Dir(t.TempDir())
	if _, ok := d.Lookup("BTC"); ok {
		t.Fatal("an empty directory answered a lookup")
	}
	path, err := d.Put("BTC", "image/png; charset=binary", []byte("png"))
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Ext(path) != ".png" {
		t.Errorf("stored as %s, want .png", path)
	}
	got, ok := d.Lookup("BTC")
	if !ok || got != path {
		t.Errorf("lookup = %q %v, want %q", got, ok, path)
	}
}

func TestPutRefusesATypeItCannotServe(t *testing.T) {
	d := Dir(t.TempDir())
	if _, err := d.Put("BTC", "text/html", []byte("<html>")); err == nil {
		t.Error("stored an HTML page as a logo")
	}
}

func TestLookupSkipsAnEmptyFile(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "ETH.png"), nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if _, ok := Dir(dir).Lookup("ETH"); ok {
		t.Error("an empty file counted as a kept logo")
	}
}
