#!/usr/bin/env bash
# Starts the terminal: the database, then the daemon serving the built page.
#
#   ./deploy/start.sh                     http://127.0.0.1:8787
#   ./deploy/start.sh --v                 the same, with debug logging
#   ./deploy/start.sh --auth=none         market data only, no account
#
# Run ./deploy/setup.sh once before the first start. Arguments go to the
# daemon; `./bin/awansid.exe -h` lists them. Ctrl+C stops the terminal, and
# the database keeps running in Docker until `docker compose stop`.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

# shellcheck source=deploy/env.sh
. deploy/env.sh

if [ ! -f frontend/dist/index.html ]; then
  echo "The page has not been built. Run ./deploy/setup.sh first." >&2
  exit 1
fi

# Cheap when nothing changed: Go's build cache answers it. After a git pull it
# is what puts the new daemon in place; the page is rebuilt by setup.sh.
echo "building the daemon"
build_daemon release

bind="${AWANSI_BIND:-127.0.0.1:8787}"
echo
echo "Awansi is starting. Open http://$bind in your browser."
echo "Ctrl+C stops it."
echo
exec "$daemon_bin" --auth=local --bind "$bind" --static ./frontend/dist "$@"
