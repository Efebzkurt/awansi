package desktop

import (
	"crypto/rand"
	"encoding/base64"
	"errors"
	"io/fs"
	"os"
	"slices"
	"strings"
)

// The settings the desktop app writes for itself.
const (
	// EnvMasterKey seals the exchange keys the ledger holds. Lost, every
	// connected exchange has to be connected again.
	EnvMasterKey = "AWANSI_MASTER_KEY"
	// EnvDBPassword is the password of the Postgres the app carries.
	EnvDBPassword = "AWANSI_DESKTOP_DB_PASSWORD"
)

// EnsureSettings writes the settings a first launch needs into the file at
// path, creating it, and leaves every one already there as it is: a master
// key is never replaced, since a new one would leave every sealed exchange
// key unreadable.
func EnsureSettings(path string) error {
	have := map[string]string{}
	if f, err := os.Open(path); err == nil {
		have, err = ReadEnv(f)
		f.Close()
		if err != nil {
			return err
		}
	} else if !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	set := map[string]string{}
	if have[EnvMasterKey] == "" {
		set[EnvMasterKey] = random(32)
	}
	if have[EnvDBPassword] == "" {
		set[EnvDBPassword] = random(24)
	}
	if len(set) == 0 {
		return nil
	}
	return WriteSettings(path, set)
}

// WriteSettings sets keys in the settings file at path: a key already there
// has its line replaced where it stands, a new one is added at the end, and
// comments and every other line are kept. The file is written whole through a
// temporary one, readable by this user only.
func WriteSettings(path string, set map[string]string) error {
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	var lines []string
	if len(old) > 0 {
		lines = strings.Split(strings.TrimRight(string(old), "\r\n"), "\n")
	} else {
		lines = []string{"# Awansi's settings. Back this file up: the master key in it seals", "# every exchange key the terminal holds.", ""}
	}
	done := map[string]bool{}
	for i, line := range lines {
		key, _, ok := strings.Cut(strings.TrimPrefix(strings.TrimSpace(line), "export "), "=")
		key = strings.TrimSpace(key)
		if v, want := set[key]; ok && want && !strings.HasPrefix(strings.TrimSpace(line), "#") {
			lines[i] = key + "=" + v
			done[key] = true
		}
	}
	keys := make([]string, 0, len(set))
	for k := range set {
		if !done[k] {
			keys = append(keys, k)
		}
	}
	slices.Sort(keys)
	for _, k := range keys {
		lines = append(lines, k+"="+set[k])
	}
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, []byte(strings.Join(lines, "\n")+"\n"), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}

// random is n random bytes in standard base64, the form the master key is
// read in.
func random(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic(err)
	}
	return base64.StdEncoding.EncodeToString(b)
}
