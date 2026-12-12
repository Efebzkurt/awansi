#!/usr/bin/env bash
# Gets a fresh clone ready to run. Safe to run again: after a git pull, it is
# what rebuilds the page and the daemon.
#
#   ./deploy/setup.sh
#
# What it does:
#   1. checks that Go and Node are installed
#   2. fetches the Postgres for this machine, unless it already has
#   3. installs the frontend's packages and builds the page
#   4. builds the daemon and awansictl into ./bin
#
# No Docker: the daemon runs on the Windows app's own Postgres and settings,
# and the first ./deploy/up.sh starts them, see deploy/dev.sh. To use the
# terminal rather than work on it, install the Windows app instead:
# ./deploy/build-desktop.sh, then bin/Awansi-setup.exe.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

fail() { echo "$*" >&2; exit 1; }

# ---- 1. the tools -----------------------------------------------------------

need_go="$(awk '/^go /{print $2}' go.mod)"
command -v go > /dev/null || fail "Go is not installed. Get Go $need_go or newer from https://go.dev/dl/"
command -v node > /dev/null || fail "Node.js is not installed. Get Node 20 or newer from https://nodejs.org/"
command -v npm > /dev/null || fail "npm is not installed. It comes with Node.js: https://nodejs.org/"

node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 20 ] || fail "Node $(node -v) is too old. Node 20 or newer is needed."

# go.mod's go line is enforced by the go command itself (it fetches the
# toolchain it names when it can), so it is only reported here.
echo "go     $(go env GOVERSION)  (go.mod asks for $need_go)"
echo "node   $(node -v)"
echo

# ---- 2. Postgres ----------------------------------------------------------------

./deploy/fetch-postgres.sh here
echo

# ---- 3. the page --------------------------------------------------------------

echo "installing the frontend's packages"
npm --prefix frontend ci --no-audit --no-fund
echo "building the page"
npm --prefix frontend run build
echo

# ---- 4. the binaries ----------------------------------------------------------

# The first build compiles every dependency and takes a few minutes; later ones
# come out of Go's cache.
echo "building the daemon and awansictl"
go build -o ./bin/awansid.exe ./cmd/awansid
go build -o ./bin/awansictl.exe ./cmd/awansictl
echo

echo "Ready. Start the daemon and the Vite dev server with:"
echo
echo "  ./deploy/up.sh"
echo
echo "The first start writes the app's settings, with a new master key, unless"
echo "the app already has: %APPDATA%\\Awansi\\.env.local on Windows. Back that"
echo "file up. If the key is lost, every exchange key connected to the terminal"
echo "has to be connected again."
