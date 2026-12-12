package localdb

import (
	"path/filepath"
	"testing"
)

// The names deploy/fetch-postgres.sh writes for each machine it fetches for.
func TestTxzNamesTheBuildForEachMachine(t *testing.T) {
	for _, c := range []struct{ goos, goarch, want string }{
		{"windows", "amd64", "postgres-windows-x86_64.txz"},
		{"linux", "amd64", "postgres-linux-x86_64.txz"},
		{"darwin", "amd64", "postgres-darwin-x86_64.txz"},
		{"darwin", "arm64", "postgres-darwin-arm_64.txz"},
		{"windows", "arm64", ""},
	} {
		if got := txzFor(c.goos, c.goarch); got != c.want {
			t.Errorf("%s/%s: got %q, want %q", c.goos, c.goarch, got, c.want)
		}
	}
}

// The app and a daemon started with -app-db must open the very same
// database, or development drifts onto a copy again.
func TestForAppIsTheAppsDatabase(t *testing.T) {
	local := filepath.Join("C:", "Users", "x", "AppData", "Local", "Awansi")
	db := ForApp(local, 5434, "pw", nil)
	if db.Bin != filepath.Join(local, "postgres-"+Version) || db.Data != filepath.Join(local, "db") ||
		db.Log != filepath.Join(local, "postgres.log") {
		t.Fatalf("folders: %+v", db)
	}
	if db.URL() != "postgres://awansi:pw@127.0.0.1:5434/awansi?sslmode=disable" {
		t.Fatalf("url %s", db.URL())
	}
}

func TestAppPortMovesWithItsSetting(t *testing.T) {
	t.Setenv(EnvAppPort, "")
	if AppPort() != 5434 {
		t.Fatalf("default %d", AppPort())
	}
	t.Setenv(EnvAppPort, "6001")
	if AppPort() != 6001 {
		t.Fatalf("moved %d", AppPort())
	}
}
