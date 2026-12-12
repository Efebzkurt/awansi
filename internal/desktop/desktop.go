// Package desktop is what the desktop app keeps on disk: its folder, the
// settings file the daemon reads, its log, and where its window was.
//
// None of it touches a window. cmd/awansi-desktop is the half that does, and
// builds on Windows only; this half builds and is tested everywhere.
package desktop

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

// Dir is the app's own folder, %APPDATA%\Awansi on Windows, created if it is
// not there yet.
func Dir() (string, error) {
	base, err := os.UserConfigDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "Awansi")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

// ReadEnv reads a settings file in the form deploy/setup.sh writes
// .env.local: KEY=VALUE lines, # comments, blank lines, and an optional
// "export " or quotes around the value, since the file is also sourced by a
// shell.
func ReadEnv(r io.Reader) (map[string]string, error) {
	out := map[string]string{}
	sc := bufio.NewScanner(r)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		line = strings.TrimPrefix(line, "export ")
		key, value, ok := strings.Cut(line, "=")
		key = strings.TrimSpace(key)
		if !ok || key == "" || strings.ContainsAny(key, " \t") {
			return nil, fmt.Errorf("line %d is not KEY=VALUE", n)
		}
		value = strings.TrimSpace(value)
		if len(value) >= 2 && (value[0] == '"' || value[0] == '\'') && value[len(value)-1] == value[0] {
			value = value[1 : len(value)-1]
		}
		out[key] = value
	}
	return out, sc.Err()
}

// LoadEnv reads the settings file at path into the environment. A variable
// already set wins over the file, so one can be overridden for a single run.
// A missing file is not an error: the daemon then says what it lacks.
func LoadEnv(path string) error {
	f, err := os.Open(path)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	defer f.Close()
	env, err := ReadEnv(f)
	if err != nil {
		return fmt.Errorf("%s: %w", path, err)
	}
	for k, v := range env {
		if _, set := os.LookupEnv(k); !set {
			if err := os.Setenv(k, v); err != nil {
				return err
			}
		}
	}
	return nil
}

// OpenLog opens the app's log for appending. A log past maxBytes is moved
// aside to name.1 first, replacing the one before, so the folder holds two at
// most.
func OpenLog(path string, maxBytes int64) (*os.File, error) {
	if st, err := os.Stat(path); err == nil && st.Size() > maxBytes {
		_ = os.Rename(path, path+".1")
	}
	return os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600)
}

// Window is where the window was when it was last closed.
type Window struct {
	X, Y, Width, Height int
	// Maximised windows reopen maximised; X to Height are then the size it
	// had before, which it goes back to when restored.
	Maximised bool
}

// Fallback is the window the app opens with the first time: maximised, since
// a terminal wants the whole screen and a fixed size can be taller than a
// small one, and a size to go back to when restored.
var Fallback = Window{Width: 1280, Height: 760, Maximised: true}

// LoadWindow reads the saved window, or Fallback when there is none or it is
// unreadable or too small to be a real one.
func LoadWindow(path string) Window {
	b, err := os.ReadFile(path)
	if err != nil {
		return Fallback
	}
	var w Window
	if json.Unmarshal(b, &w) != nil || w.Width < 400 || w.Height < 300 {
		return Fallback
	}
	return w
}

// SaveWindow writes the window, through a temporary file so a crash halfway
// leaves the last good one.
func SaveWindow(path string, w Window) error {
	b, err := json.Marshal(w)
	if err != nil {
		return err
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// LocalDir is the app's folder for what is large and belongs to this machine
// only, %LOCALAPPDATA%\Awansi on Windows: the database, its binaries, the
// window's browser data. Created if it is not there yet.
func LocalDir() (string, error) {
	base, err := os.UserCacheDir()
	if err != nil {
		return "", err
	}
	dir := filepath.Join(base, "Awansi")
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return "", err
	}
	return dir, nil
}

// StartCommand is the command line Start with Windows runs: the program in
// double quotes, as Windows reads a path that may hold spaces, and started
// in the tray. Not Go's quoting, which would double every backslash.
func StartCommand(exe string) string {
	return `"` + exe + `" --hidden`
}
