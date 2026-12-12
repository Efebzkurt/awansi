package desktop

import (
	"errors"

	"golang.org/x/sys/windows/registry"
)

// StartWithWindows is the setting that starts Awansi when the user signs in
// to Windows: a value under the user's own Run key, which needs no
// administrator and which Windows' Startup apps page lists and can switch
// off.
var StartWithWindows = Autostart{Key: `Software\Microsoft\Windows\CurrentVersion\Run`, Name: "Awansi"}

// Autostart is one program started at sign-in, named Name under the
// current user's Key.
type Autostart struct {
	Key, Name string
}

// Enabled is whether the value is there.
func (a Autostart) Enabled() bool {
	k, err := registry.OpenKey(registry.CURRENT_USER, a.Key, registry.QUERY_VALUE)
	if err != nil {
		return false
	}
	defer k.Close()
	_, _, err = k.GetStringValue(a.Name)
	return err == nil
}

// Set writes command as the value, or removes it. Removing one that is not
// there is not an error.
func (a Autostart) Set(on bool, command string) error {
	k, _, err := registry.CreateKey(registry.CURRENT_USER, a.Key, registry.SET_VALUE)
	if err != nil {
		return err
	}
	defer k.Close()
	if on {
		return k.SetStringValue(a.Name, command)
	}
	if err := k.DeleteValue(a.Name); err != nil && !errors.Is(err, registry.ErrNotExist) {
		return err
	}
	return nil
}
