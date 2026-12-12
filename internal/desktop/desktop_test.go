package desktop

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The settings file is the one deploy/setup.sh writes and a shell sources, so
// it is read the way the shell would read it.
func TestReadEnvReadsWhatTheShellReads(t *testing.T) {
	got, err := ReadEnv(strings.NewReader(`# a comment

AWANSI_DATABASE_URL=postgres://awansi:pw@localhost:5433/awansi?sslmode=disable
export AWANSI_MASTER_KEY="abc=="
  AWANSI_HL_AGENT_NAME = 'Desk two'
AWANSI_EMPTY=
`))
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]string{
		"AWANSI_DATABASE_URL":  "postgres://awansi:pw@localhost:5433/awansi?sslmode=disable",
		"AWANSI_MASTER_KEY":    "abc==",
		"AWANSI_HL_AGENT_NAME": "Desk two",
		"AWANSI_EMPTY":         "",
	}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %q, want %q", k, got[k], v)
		}
	}
}

// A line that is not KEY=VALUE is refused with its line number, rather than
// read as something it is not.
func TestReadEnvRefusesALineItCannotRead(t *testing.T) {
	_, err := ReadEnv(strings.NewReader("A=1\nnot a setting\n"))
	if err == nil || !strings.Contains(err.Error(), "line 2") {
		t.Fatalf("err = %v, want one naming line 2", err)
	}
}

// A variable set before the app starts wins over the file, and a missing file
// is no error.
func TestLoadEnvLeavesWhatIsAlreadySet(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".env.local")
	if err := os.WriteFile(path, []byte("AWANSI_T_ONE=file\nAWANSI_T_TWO=file\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Setenv("AWANSI_T_ONE", "shell")
	t.Setenv("AWANSI_T_TWO", "")
	os.Unsetenv("AWANSI_T_TWO")
	if err := LoadEnv(path); err != nil {
		t.Fatal(err)
	}
	if v := os.Getenv("AWANSI_T_ONE"); v != "shell" {
		t.Errorf("AWANSI_T_ONE = %q, want the shell's", v)
	}
	if v := os.Getenv("AWANSI_T_TWO"); v != "file" {
		t.Errorf("AWANSI_T_TWO = %q, want the file's", v)
	}
	if err := LoadEnv(filepath.Join(t.TempDir(), "missing")); err != nil {
		t.Errorf("a missing file: %v", err)
	}
}

// The window comes back where it was, and a saved window that cannot be a
// real one gives the first-run size instead.
func TestTheWindowComesBackWhereItWas(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "window.json")
	if got := LoadWindow(path); got != Fallback {
		t.Fatalf("no file: %+v, want the fallback", got)
	}
	w := Window{X: -1600, Y: 40, Width: 1500, Height: 950, Maximised: true}
	if err := SaveWindow(path, w); err != nil {
		t.Fatal(err)
	}
	if got := LoadWindow(path); got != w {
		t.Fatalf("got %+v, want %+v", got, w)
	}
	if err := os.WriteFile(path, []byte(`{"Width":10,"Height":10}`), 0o600); err != nil {
		t.Fatal(err)
	}
	if got := LoadWindow(path); got != Fallback {
		t.Fatalf("a 10x10 window: %+v, want the fallback", got)
	}
}

// A log past its size is moved aside once, so the folder never holds more
// than two.
func TestTheLogIsMovedAsideWhenFull(t *testing.T) {
	path := filepath.Join(t.TempDir(), "awansi.log")
	if err := os.WriteFile(path, []byte(strings.Repeat("x", 100)), 0o600); err != nil {
		t.Fatal(err)
	}
	f, err := OpenLog(path, 50)
	if err != nil {
		t.Fatal(err)
	}
	f.Close()
	if st, err := os.Stat(path); err != nil || st.Size() != 0 {
		t.Fatalf("the new log is not empty: %v %v", st, err)
	}
	if st, err := os.Stat(path + ".1"); err != nil || st.Size() != 100 {
		t.Fatalf("the full log was not moved aside: %v %v", st, err)
	}
}

// A first launch gets a master key and a database password; a later one
// keeps the ones it has, since a new master key would strand every sealed
// exchange key.
func TestEnsureSettingsNeverReplacesTheMasterKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".env.local")
	if err := EnsureSettings(path); err != nil {
		t.Fatal(err)
	}
	first := readAll(t, path)
	if len(first[EnvMasterKey]) != 44 || first[EnvDBPassword] == "" {
		t.Fatalf("first launch wrote %v", first)
	}
	if err := EnsureSettings(path); err != nil {
		t.Fatal(err)
	}
	if again := readAll(t, path); again[EnvMasterKey] != first[EnvMasterKey] || again[EnvDBPassword] != first[EnvDBPassword] {
		t.Fatal("a second launch replaced a setting")
	}
	if st, _ := os.Stat(path); st.Size() == 0 {
		t.Fatal("empty file")
	}
}

// Writing a setting replaces its line where it stands and keeps the comments
// around it, so a file someone annotated stays theirs.
func TestWriteSettingsKeepsTheRestOfTheFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), ".env.local")
	if err := os.WriteFile(path, []byte("# mine\nAWANSI_A=1\n# AWANSI_B=commented\nAWANSI_C=3\n"), 0o600); err != nil {
		t.Fatal(err)
	}
	if err := WriteSettings(path, map[string]string{"AWANSI_A": "one", "AWANSI_B": "two"}); err != nil {
		t.Fatal(err)
	}
	b, _ := os.ReadFile(path)
	want := "# mine\nAWANSI_A=one\n# AWANSI_B=commented\nAWANSI_C=3\nAWANSI_B=two\n"
	if string(b) != want {
		t.Fatalf("file is\n%s\nwant\n%s", b, want)
	}
}

func readAll(t *testing.T, path string) map[string]string {
	t.Helper()
	f, err := os.Open(path)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	m, err := ReadEnv(f)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

// The command keeps the path's backslashes as they are; Windows does not
// read escapes in a command line.
func TestStartCommandQuotesThePathTheWindowsWay(t *testing.T) {
	got := StartCommand(`C:\Program Files\Awansi\Awansi.exe`)
	if want := `"C:\Program Files\Awansi\Awansi.exe" --hidden`; got != want {
		t.Fatalf("got %s, want %s", got, want)
	}
}
