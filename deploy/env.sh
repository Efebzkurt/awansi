# Sourced by deploy/dev.sh: how the daemon is built. Not run on its own.
# Kept apart from dev.sh, which ends by running the daemon, so CI can check
# build_daemon under macOS's bash 3.2.
#
# Expects to be sourced from the repository root.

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
