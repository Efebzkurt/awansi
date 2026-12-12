package desktop

import (
	"testing"

	"golang.org/x/sys/windows/registry"
)

// The setting goes on and off, and off twice is no error. Against a key of
// the test's own, so the user's real Run key is never touched.
func TestStartWithWindowsGoesOnAndOff(t *testing.T) {
	a := Autostart{Key: `Software\AwansiTest\Run`, Name: "Awansi"}
	t.Cleanup(func() {
		_ = registry.DeleteKey(registry.CURRENT_USER, a.Key)
		_ = registry.DeleteKey(registry.CURRENT_USER, `Software\AwansiTest`)
	})
	if a.Enabled() {
		t.Fatal("on before it was set")
	}
	if err := a.Set(true, `"C:\Program Files\Awansi\Awansi.exe" --hidden`); err != nil {
		t.Fatal(err)
	}
	if !a.Enabled() {
		t.Fatal("not on after it was set")
	}
	for i := 0; i < 2; i++ {
		if err := a.Set(false, ""); err != nil {
			t.Fatalf("off, time %d: %v", i+1, err)
		}
	}
	if a.Enabled() {
		t.Fatal("still on after it was switched off")
	}
}
