#!/usr/bin/env bash
# The daemon for working on the terminal, with the Vite dev server in front.
#
#   ./deploy/dev.sh            the daemon, on 127.0.0.1:8787
#   ./deploy/dev.sh --v        the same, with debug logging
#
# It runs on the Windows app's own ledger and settings, starting the app's
# Postgres if it is not running, so what is tried here is the account the
# app trades. The app and this daemon both want port 8787: quit the app from
# its tray first. Pair it with `npm --prefix frontend run dev`
# (http://localhost:5175), or run ./deploy/up.sh for both.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

# shellcheck source=deploy/env.sh
. deploy/env.sh

# Only unpacked where the app has not unpacked its own, which on a machine
# with the app installed it already has; fetched once, then kept.
./deploy/fetch-postgres.sh here ||
  echo "Postgres could not be fetched; the app's own copy is used if it has one." >&2

# Built to a binary rather than run through `go run`, and the reason is memory:
# `go run` compiles inside the process it then supervises for as long as the
# daemon is up, and with a browser and an editor already resident, that
# spike is what gets the daemon killed. The build cache means only the
# first build is slow.
echo "building the daemon"
build_daemon

echo "starting the daemon on 127.0.0.1:8787"
exec "$daemon_bin" --auth=local --app-db "$@"
