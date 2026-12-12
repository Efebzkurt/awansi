//go:build !windows

package desktop

import "errors"

// StartWithWindows is Windows only.
var StartWithWindows = Autostart{}

// Autostart is Windows only.
type Autostart struct{ Key, Name string }

// Enabled is always false off Windows.
func (Autostart) Enabled() bool { return false }

// Set is not possible off Windows.
func (Autostart) Set(bool, string) error { return errors.ErrUnsupported }
