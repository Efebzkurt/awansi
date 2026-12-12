//go:build windows

// Command awansi-setup installs Awansi for the Windows user who runs it: the
// one program file into %LOCALAPPDATA%\Programs\Awansi, a Start menu and a
// desktop shortcut, and an entry in Windows' installed apps whose uninstall
// is Awansi.exe --uninstall. Run again with a newer Awansi inside, it is the
// update: the running Awansi is asked to quit, the file is replaced, and it
// is started again. No administrator, no wizard; it asks once and does it.
//
// It carries the Awansi.exe it installs, so it is built after it:
//
//	./deploy/build-desktop.sh
package main

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"time"

	"golang.org/x/sys/windows"

	"github.com/efebzkurt/awansi/internal/desktop"
	"github.com/efebzkurt/awansi/internal/version"
)

const title = "Awansi setup"

func main() {
	if program == nil {
		desktop.Ask(title, "This setup was built without Awansi in it.", windows.MB_OK|windows.MB_ICONERROR)
		os.Exit(1)
	}
	in, err := desktop.ThisUser()
	if err != nil {
		fail(err)
	}
	first := !in.Installed()
	verb := "Install"
	if !first {
		verb = "Update to"
	}
	if !desktop.Ask(title, fmt.Sprintf("%s Awansi %s for this Windows user?\n\nIt goes in %s.", verb, version.String(), in.Dir),
		windows.MB_OKCANCEL|windows.MB_ICONQUESTION) {
		return
	}
	if !desktop.WebView2Present() {
		desktop.Ask(title, "Awansi draws its window with Microsoft Edge WebView2, which this Windows does not have yet.\n\n"+
			"Install it from the page that opens now, then run this setup again.", windows.MB_OK|windows.MB_ICONWARNING)
		open("https://developer.microsoft.com/microsoft-edge/webview2/")
		return
	}

	// An Awansi already running holds its file: asked to quit the way its
	// tray's Quit does, so the ledger is closed properly, and given time.
	if !first {
		quit := exec.Command(in.Exe(), "--quit")
		hide(quit)
		_ = quit.Run()
	}
	if err := in.Put(program, time.Minute); err != nil {
		fail(err)
	}
	if err := in.Shortcuts(first); err != nil {
		fail(err)
	}
	if err := in.Register(version.String(), int64(len(program))); err != nil {
		fail(err)
	}

	start := exec.Command(in.Exe())
	start.Dir = in.Dir
	if err := start.Start(); err != nil {
		fail(err)
	}
}

func fail(err error) {
	desktop.Ask(title, "Awansi could not be installed:\n\n"+err.Error(), windows.MB_OK|windows.MB_ICONERROR)
	os.Exit(1)
}

func open(url string) {
	verb, _ := windows.UTF16PtrFromString("open")
	u, _ := windows.UTF16PtrFromString(url)
	_ = windows.ShellExecute(0, verb, u, nil, nil, windows.SW_SHOWNORMAL)
}

func hide(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
}
