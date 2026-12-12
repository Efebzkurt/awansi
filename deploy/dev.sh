#!/usr/bin/env bash
# The daemon for working on the terminal, with the Vite dev server in front.
#
#   ./deploy/dev.sh            the daemon, on 127.0.0.1:8787
#   ./deploy/dev.sh --v        the same, with debug logging
#
# Pair it with `npm --prefix frontend run dev` (http://localhost:5175), or run
# ./deploy/up.sh for both. To use the terminal rather than change it,
# install the Windows app: ./deploy/build-desktop.sh, then bin/Awansi-setup.exe.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

# shellcheck source=deploy/env.sh
. deploy/env.sh

# Built to a binary rather than run through `go run`, and the reason is memory:
# `go run` compiles inside the process it then supervises for as long as the
# daemon is up, and with a browser, an editor and the Docker VM already
# resident, that spike is what gets the daemon killed. The build cache means
# only the first build is slow.
echo "building the daemon"
build_daemon

echo "starting the daemon on 127.0.0.1:8787"
exec "$daemon_bin" --auth=local "$@"
