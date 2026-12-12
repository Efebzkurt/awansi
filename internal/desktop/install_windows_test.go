package desktop

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"golang.org/x/sys/windows/registry"
)

// An install puts the program, its shortcuts and its entry in installed apps
// in place, a second one replaces the program, and Unregister takes back
// everything outside the folder. In folders and a registry key of the
// test's own.
func TestInstallAndUnregister(t *testing.T) {
	dir := t.TempDir()
	in := Install{
		Dir:          filepath.Join(dir, "Programs", "Awansi"),
		StartMenu:    filepath.Join(dir, "Start"),
		Desktop:      filepath.Join(dir, "Desktop"),
		UninstallKey: `Software\AwansiTest\Uninstall\Awansi`,
		Autostart:    Autostart{Key: `Software\AwansiTest\Run`, Name: "Awansi"},
	}
	t.Cleanup(func() {
		_ = registry.DeleteKey(registry.CURRENT_USER, in.UninstallKey)
		_ = registry.DeleteKey(registry.CURRENT_USER, `Software\AwansiTest\Uninstall`)
		_ = registry.DeleteKey(registry.CURRENT_USER, `Software\AwansiTest\Run`)
		_ = registry.DeleteKey(registry.CURRENT_USER, `Software\AwansiTest`)
	})
	for _, d := range []string{in.StartMenu, in.Desktop} {
		if err := os.MkdirAll(d, 0o755); err != nil {
			t.Fatal(err)
		}
	}

	if err := in.Put([]byte("first"), time.Second); err != nil {
		t.Fatal(err)
	}
	if err := in.Put([]byte("second"), time.Second); err != nil {
		t.Fatal(err)
	}
	if b, _ := os.ReadFile(in.Exe()); string(b) != "second" {
		t.Fatalf("the program is %q after the update", b)
	}
	if err := in.Shortcuts(true); err != nil {
		t.Fatal(err)
	}
	if err := in.Autostart.Set(true, StartCommand(in.Exe())); err != nil {
		t.Fatal(err)
	}
	if err := in.Register("1.2.3", 52<<20); err != nil {
		t.Fatal(err)
	}
	k, err := registry.OpenKey(registry.CURRENT_USER, in.UninstallKey, registry.QUERY_VALUE)
	if err != nil {
		t.Fatal(err)
	}
	un, _, _ := k.GetStringValue("UninstallString")
	ver, _, _ := k.GetStringValue("DisplayVersion")
	k.Close()
	if un != `"`+in.Exe()+`" --uninstall` || ver != "1.2.3" {
		t.Fatalf("uninstall entry: %q %q", un, ver)
	}
	for _, lnk := range []string{filepath.Join(in.StartMenu, "Awansi.lnk"), filepath.Join(in.Desktop, "Awansi.lnk")} {
		if _, err := os.Stat(lnk); err != nil {
			t.Fatalf("no shortcut: %v", err)
		}
	}

	if err := in.Unregister(); err != nil {
		t.Fatal(err)
	}
	if _, err := registry.OpenKey(registry.CURRENT_USER, in.UninstallKey, registry.QUERY_VALUE); err == nil {
		t.Fatal("still listed in installed apps")
	}
	if in.Autostart.Enabled() {
		t.Fatal("still starts with Windows")
	}
	for _, lnk := range []string{filepath.Join(in.StartMenu, "Awansi.lnk"), filepath.Join(in.Desktop, "Awansi.lnk")} {
		if _, err := os.Stat(lnk); err == nil {
			t.Fatalf("%s is still there", lnk)
		}
	}
}

// The uninstaller asks for its own folder to go while its program is still
// running from it: the removal waits for the file to be let go, and a path
// with a space survives being handed to cmd.exe.
func TestRemoveLaterWaitsForTheFileToBeFree(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "Programs here", "Awansi")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	held, err := os.Create(filepath.Join(dir, "Awansi.exe"))
	if err != nil {
		t.Fatal(err)
	}
	if err := RemoveLater(dir); err != nil {
		t.Fatal(err)
	}
	time.Sleep(3 * time.Second)
	if _, err := os.Stat(dir); err != nil {
		t.Fatalf("gone while its file was open: %v", err)
	}
	held.Close()
	for deadline := time.Now().Add(10 * time.Second); time.Now().Before(deadline); time.Sleep(200 * time.Millisecond) {
		if _, err := os.Stat(dir); os.IsNotExist(err) {
			return
		}
	}
	t.Fatal("still there after the file was let go")
}
