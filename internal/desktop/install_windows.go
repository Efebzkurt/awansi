package desktop

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Install is where Awansi goes on this machine, for this Windows user only:
// nothing in it needs an administrator, and the Postgres it carries refuses
// to run as one anyway.
type Install struct {
	// Dir holds Awansi.exe, %LOCALAPPDATA%\Programs\Awansi.
	Dir string
	// StartMenu and Desktop are the folders its shortcuts go in.
	StartMenu, Desktop string
	// UninstallKey is its entry in Windows' installed apps, under the
	// current user.
	UninstallKey string
	// Autostart is its Start with Windows setting, which an uninstall
	// switches off.
	Autostart Autostart
}

// ThisUser is the install for the user running it.
func ThisUser() (Install, error) {
	programs, err := windows.KnownFolderPath(windows.FOLDERID_UserProgramFiles, windows.KF_FLAG_CREATE)
	if err != nil {
		return Install{}, err
	}
	menu, err := windows.KnownFolderPath(windows.FOLDERID_Programs, windows.KF_FLAG_CREATE)
	if err != nil {
		return Install{}, err
	}
	desk, err := windows.KnownFolderPath(windows.FOLDERID_Desktop, 0)
	if err != nil {
		return Install{}, err
	}
	return Install{
		Dir:          filepath.Join(programs, "Awansi"),
		StartMenu:    menu,
		Desktop:      desk,
		UninstallKey: `Software\Microsoft\Windows\CurrentVersion\Uninstall\Awansi`,
		Autostart:    StartWithWindows,
	}, nil
}

// Exe is the installed program.
func (i Install) Exe() string { return filepath.Join(i.Dir, "Awansi.exe") }

// Installed is whether Awansi is there.
func (i Install) Installed() bool {
	_, err := os.Stat(i.Exe())
	return err == nil
}

// Put writes the program into place. A running Awansi holds its file open,
// so a replacement is retried until wait is up, for the time the running one
// takes to quit.
func (i Install) Put(program []byte, wait time.Duration) error {
	if err := os.MkdirAll(i.Dir, 0o755); err != nil {
		return err
	}
	tmp := i.Exe() + ".new"
	if err := os.WriteFile(tmp, program, 0o755); err != nil {
		return err
	}
	deadline := time.Now().Add(wait)
	for {
		err := os.Rename(tmp, i.Exe())
		if err == nil {
			return nil
		}
		if time.Now().After(deadline) {
			_ = os.Remove(tmp)
			return fmt.Errorf("Awansi is still running and its file could not be replaced: %w", err)
		}
		time.Sleep(300 * time.Millisecond)
	}
}

// Shortcuts puts Awansi in the Start menu, and on the desktop too when
// desktop is true. The setup asks for the desktop one only the first time,
// so one the user deleted is not put back by an update.
func (i Install) Shortcuts(desktop bool) error {
	if err := Shortcut(filepath.Join(i.StartMenu, "Awansi.lnk"), i.Exe()); err != nil {
		return err
	}
	if desktop {
		return Shortcut(filepath.Join(i.Desktop, "Awansi.lnk"), i.Exe())
	}
	return nil
}

// Register lists Awansi in Windows' installed apps, with its uninstaller.
func (i Install) Register(version string, size int64) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, i.UninstallKey, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	for name, v := range map[string]string{
		"DisplayName":     "Awansi",
		"DisplayVersion":  version,
		"Publisher":       "Awansi",
		"DisplayIcon":     i.Exe(),
		"InstallLocation": i.Dir,
		"UninstallString": `"` + i.Exe() + `" --uninstall`,
	} {
		if err := k.SetStringValue(name, v); err != nil {
			return err
		}
	}
	for name, v := range map[string]uint32{"NoModify": 1, "NoRepair": 1, "EstimatedSize": uint32(size / 1024)} {
		if err := k.SetDWordValue(name, v); err != nil {
			return err
		}
	}
	return nil
}

// Unregister takes away everything Register, Shortcuts and Start with
// Windows put outside the program's folder.
func (i Install) Unregister() error {
	var errs []error
	if err := registry.DeleteKey(registry.CURRENT_USER, i.UninstallKey); err != nil && !errors.Is(err, registry.ErrNotExist) {
		errs = append(errs, err)
	}
	if err := i.Autostart.Set(false, ""); err != nil {
		errs = append(errs, err)
	}
	for _, lnk := range []string{filepath.Join(i.StartMenu, "Awansi.lnk"), filepath.Join(i.Desktop, "Awansi.lnk")} {
		if err := os.Remove(lnk); err != nil && !errors.Is(err, os.ErrNotExist) {
			errs = append(errs, err)
		}
	}
	return errors.Join(errs...)
}

// RemoveLater deletes dir once this process has exited: a running program
// cannot delete its own file, so a hidden cmd.exe tries every second, for
// half a minute, until the folder is gone.
func RemoveLater(dir string) error {
	if strings.ContainsAny(dir, `"%&|<>^`) {
		return fmt.Errorf("%s cannot be removed from cmd.exe", dir)
	}
	cmd := exec.Command(os.Getenv("ComSpec"))
	// The line is given whole: Go's quoting of arguments is not cmd.exe's.
	cmd.SysProcAttr = &syscall.SysProcAttr{
		HideWindow:    true,
		CreationFlags: 0x08000000,
		CmdLine:       `/d /c "for /l %i in (1,1,30) do @(ping -n 2 127.0.0.1 >nul & rmdir /s /q "` + dir + `" 2>nul & if not exist "` + dir + `" exit)"`,
	}
	return cmd.Start()
}

// Shortcut writes a .lnk at path that opens target, through Windows' own
// shell object, from a PowerShell with no window.
func Shortcut(path, target string) error {
	esc := func(s string) string { return strings.ReplaceAll(s, "'", "''") }
	script := fmt.Sprintf(`$s = (New-Object -ComObject WScript.Shell).CreateShortcut('%s'); $s.TargetPath = '%s'; $s.WorkingDirectory = '%s'; $s.IconLocation = '%s,0'; $s.Save()`,
		esc(path), esc(target), esc(filepath.Dir(target)), esc(target))
	cmd := exec.Command("powershell.exe", "-NoProfile", "-NonInteractive", "-Command", script)
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	if out, err := cmd.CombinedOutput(); err != nil {
		return fmt.Errorf("shortcut %s: %w: %s", path, err, strings.TrimSpace(string(out)))
	}
	return nil
}

// WebView2Present is whether the browser engine the window draws with is
// installed. Windows 11 ships it; an old Windows 10 may not have it.
func WebView2Present() bool {
	const client = `SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}`
	for _, at := range []struct {
		root registry.Key
		path string
	}{
		{registry.LOCAL_MACHINE, client},
		{registry.LOCAL_MACHINE, strings.Replace(client, `WOW6432Node\`, "", 1)},
		{registry.CURRENT_USER, strings.Replace(client, `WOW6432Node\`, "", 1)},
	} {
		k, err := registry.OpenKey(at.root, at.path, registry.QUERY_VALUE)
		if err != nil {
			continue
		}
		v, _, err := k.GetStringValue("pv")
		k.Close()
		if err == nil && v != "" && v != "0.0.0.0" {
			return true
		}
	}
	return false
}

// Ask shows a Windows message box and reports whether Yes or OK was pressed.
func Ask(title, text string, flags uint32) bool {
	t, _ := windows.UTF16PtrFromString(title)
	m, _ := windows.UTF16PtrFromString(text)
	r, _ := windows.MessageBox(0, m, t, flags)
	return r == 6 || r == 1 // IDYES, IDOK
}
