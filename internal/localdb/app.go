package localdb

import (
	"io"
	"os"
	"path/filepath"
	"runtime"
	"strconv"
)

// Version is the Postgres release the desktop app carries, the one
// deploy/fetch-postgres.sh fetches. The folder it is unpacked to is named
// after it, so a build that carries a new one unpacks it beside the old
// rather than over it.
const Version = "16.9.0"

// EnvAppPort moves the app's database off its usual port.
const EnvAppPort = "AWANSI_DESKTOP_DB_PORT"

// AppPort is where the app's database listens, on loopback only: 5434, beside
// the usual 5432, so it cannot collide with a Postgres somebody already runs,
// unless EnvAppPort says otherwise.
func AppPort() int {
	if n, err := strconv.Atoi(os.Getenv(EnvAppPort)); err == nil && n > 0 {
		return n
	}
	return 5434
}

// ForApp is the database the desktop app keeps in local, its folder for this
// machine: the binaries, the data and the server's log, all under it. The
// app and a daemon started with -app-db both open it this way, so they keep
// one ledger between them.
func ForApp(local string, port int, password string, out io.Writer) *DB {
	return &DB{
		Bin:      filepath.Join(local, "postgres-"+Version),
		Data:     filepath.Join(local, "db"),
		Log:      filepath.Join(local, "postgres.log"),
		Port:     port,
		User:     "awansi",
		Password: password,
		Name:     "awansi",
		Out:      out,
	}
}

// Txz is the name of the binaries for this machine, as zonky's builds call
// them and deploy/fetch-postgres.sh writes them, or "" where there are none.
func Txz() string {
	return txzFor(runtime.GOOS, runtime.GOARCH)
}

func txzFor(goos, goarch string) string {
	switch goos + "/" + goarch {
	case "windows/amd64":
		return "postgres-windows-x86_64.txz"
	case "linux/amd64":
		return "postgres-linux-x86_64.txz"
	case "darwin/amd64":
		return "postgres-darwin-x86_64.txz"
	case "darwin/arm64":
		return "postgres-darwin-arm_64.txz"
	}
	return ""
}

// Unpacked reports whether dir already holds the binaries.
func Unpacked(dir string) bool {
	for _, name := range []string{"pg_ctl.exe", "pg_ctl"} {
		if _, err := os.Stat(filepath.Join(dir, "bin", name)); err == nil {
			return true
		}
	}
	return false
}
