# Sourced by deploy/dev.sh, and so by up.sh: reads .env.local, checks it,
# and starts the database. Not run on its own.
#
# Expects to be sourced from the repository root.

if [ ! -f .env.local ]; then
  echo "There is no .env.local yet. Run ./deploy/setup.sh first." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1091
. ./.env.local
set +a

: "${AWANSI_DATABASE_URL:?.env.local must set AWANSI_DATABASE_URL; ./deploy/setup.sh writes one}"
: "${AWANSI_MASTER_KEY:?.env.local must set AWANSI_MASTER_KEY; ./deploy/setup.sh writes one}"

# The daemon migrates whatever database it is pointed at on boot, so it is only
# ever pointed at one on this machine.
case "$AWANSI_DATABASE_URL" in
  *@localhost[:/]*|*@127.0.0.1[:/]*) ;;
  *)
    echo "Refusing to start: AWANSI_DATABASE_URL is not a database on this machine." >&2
    echo "The daemon migrates the schema it is pointed at. See docker-compose.yml." >&2
    exit 1
    ;;
esac

if ! docker info > /dev/null 2>&1; then
  echo "Docker is not running. Start Docker Desktop (or the Docker service) and try again." >&2
  exit 1
fi

echo "starting the database"
docker compose up -d --wait db

# The daemon's file name: Windows wants the .exe, and anywhere else it is
# only a name, so one is used everywhere.
daemon_bin=./bin/awansid.exe

# build_daemon builds ./bin/awansid.exe. Given "release", a checkout with no
# local changes is stamped with the number in internal/version/VERSION, which the
# terminal shows in its corner; anything else shows that number with -dev
# after it, so a changed build is never mistaken for the release it started
# from.
build_daemon() {
  local flags=()
  if [ "${1:-}" = "release" ] && [ -z "$(git status --porcelain 2> /dev/null || echo changed)" ]; then
    flags=(-ldflags "-X github.com/efebzkurt/awansi/internal/version.release=$(tr -d '[:space:]' < internal/version/VERSION)")
  fi
  # The +-expansion because bash 3.2, macOS's, calls an empty array unset.
  go build ${flags[@]+"${flags[@]}"} -o "$daemon_bin" ./cmd/awansid
}
