// Command winres writes a Windows program's icon, manifest and version
// details beside its main.go, where go build links them in:
//
//	go run ./deploy/winres -name Awansi -file Awansi.exe -icon cmd/awansi-desktop/icon.png -out cmd/awansi-desktop
//
// deploy/build-desktop.sh runs it for both Windows programs.
package main

import (
	"flag"
	"fmt"
	"image/png"
	"os"
	"path/filepath"

	"github.com/efebzkurt/awansi/internal/version"
	"github.com/efebzkurt/awansi/internal/winres"
)

func main() {
	name := flag.String("name", "Awansi", "the name Windows shows for the program")
	file := flag.String("file", "Awansi.exe", "the program's file name")
	icon := flag.String("icon", "", "a square PNG, 128 pixels or more")
	out := flag.String("out", "", "the main package's folder")
	ver := flag.String("version", version.String(), "the release")
	flag.Parse()
	if err := run(*name, *file, *icon, *out, *ver); err != nil {
		fmt.Fprintln(os.Stderr, "winres:", err)
		os.Exit(1)
	}
}

func run(name, file, icon, out, ver string) error {
	f, err := os.Open(icon)
	if err != nil {
		return err
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		return fmt.Errorf("%s: %w", icon, err)
	}
	obj, err := winres.Syso(winres.Program{Name: name, File: file, Version: ver, Icon: img})
	if err != nil {
		return err
	}
	// The suffix keeps it out of every build but Windows on amd64.
	return os.WriteFile(filepath.Join(out, "rsrc_windows_amd64.syso"), obj, 0o644)
}
