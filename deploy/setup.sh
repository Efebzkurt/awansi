#!/usr/bin/env bash
# Gets a fresh clone ready to run. Safe to run again: after a git pull, it is
# what rebuilds the page and the daemon.
#
#   ./deploy/setup.sh
#
# What it does:
#   1. checks that Go, Node and Docker are installed
#   2. writes .env.local with a new master key, if there is none yet
#   3. installs the frontend's packages and builds the page
#   4. builds the daemon and awansictl into ./bin
#
# Then ./deploy/up.sh starts it for development. To use the terminal, install
# the Windows app instead: ./deploy/build-desktop.sh, then bin/Awansi-setup.exe.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

fail() { echo "$*" >&2; exit 1; }

# ---- 1. the tools -----------------------------------------------------------

need_go="$(awk '/^go /{print $2}' go.mod)"
command -v go > /dev/null || fail "Go is not installed. Get Go $need_go or newer from https://go.dev/dl/"
command -v node > /dev/null || fail "Node.js is not installed. Get Node 20 or newer from https://nodejs.org/"
command -v npm > /dev/null || fail "npm is not installed. It comes with Node.js: https://nodejs.org/"
command -v docker > /dev/null || fail "Docker is not installed. Get Docker Desktop from https://www.docker.com/products/docker-desktop/"

node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 20 ] || fail "Node $(node -v) is too old. Node 20 or newer is needed."

# go.mod's go line is enforced by the go command itself (it fetches the
# toolchain it names when it can), so it is only reported here.
echo "go     $(go env GOVERSION)  (go.mod asks for $need_go)"
echo "node   $(node -v)"
echo "docker $(docker --version | awk '{print $3}' | tr -d ,)"
echo

# ---- 2. .env.local ----------------------------------------------------------

# Never overwritten: it holds the master key every connected exchange key is
# sealed under, and a new one would leave them all unreadable.
if [ -f .env.local ]; then
  echo ".env.local is already there, leaving it as it is"
else
  key="$(node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64"))')"
  port="${AWANSI_DB_PORT:-5433}"
  # Written with a restrictive mask: the file is a secret.
  (
    umask 077
    sed -e "s|^AWANSI_MASTER_KEY=.*|AWANSI_MASTER_KEY=$key|" \
        -e "s|@127.0.0.1:5433/|@127.0.0.1:$port/|" \
        .env.local.example > .env.local
  )
  unset key
  echo "wrote .env.local with a new master key"
  echo "  Back it up somewhere safe. If the key is lost, every exchange key"
  echo "  connected to this terminal has to be connected again."
fi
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
