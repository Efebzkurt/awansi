#!/usr/bin/env bash
# Everything a local session needs, started together and checked before it says
# so.
#
#   ./deploy/up.sh             stop whatever is on the ports, start both
#   ./deploy/up.sh --v         the same, with the daemon's debug logging
#
#   daemon    127.0.0.1:8787   deploy/dev.sh, with the local database under it
#   frontend  localhost:5175   npm --prefix frontend run dev
#
# Each server writes to var/log/<name>.log. Arguments go to the daemon.
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$here"

logs="$here/var/log"
mkdir -p "$logs"

# The PIDs listening on a port. netstat rather than lsof, which Git Bash on
# Windows does not have.
listeners() {
  netstat -ano | awk -v p=":$1" '$4 == "LISTENING" && substr($2, length($2) - length(p) + 1) == p { print $5 }' | sort -u
}

stop_port() {
  local pid
  for pid in $(listeners "$1"); do
    echo "stopping pid $pid on port $1"
    taskkill //F //T //PID "$pid" > /dev/null 2>&1 || true
  done
}

# Starts a command in the background, its output in a log, and sets $spawned to
# a PID that alive() can check.
#
# On Windows it goes through Start-Process with a hidden window. Started with
# nohup and & from a shell that has no console, which is how an editor or an
# agent runs this script, every console program the job then launched got a
# console window of its own: go build runs the compiler and the linker as
# separate programs, npm runs its scripts through cmd.exe, docker compose is
# one more. Each flashed on screen for as long as it ran. A job started in a
# console that is itself hidden hands that console down, and nothing appears.
spawn() {
  local log="$1"
  shift
  local cmd
  cmd="cd $(printf %q "$here") && exec $* > $(printf %q "$log") 2>&1"
  if [ "${OS:-}" = "Windows_NT" ]; then
    local sh
    sh="$(cygpath -w "$(command -v bash)")"
    # PowerShell strings are single quoted, so a quote inside is doubled.
    spawned="$(powershell.exe -NoProfile -NonInteractive -Command \
      "(Start-Process -WindowStyle Hidden -PassThru -FilePath '${sh//\'/\'\'}' -ArgumentList '-c','\"${cmd//\'/\'\'}\"').Id" | tr -d '\r')"
  else
    nohup bash -c "$cmd" > /dev/null 2>&1 &
    spawned=$!
  fi
}

# Whether a PID from spawn() is still running. On Windows that PID is the
# Windows one, which kill -0 does not know.
alive() {
  if [ "${OS:-}" = "Windows_NT" ]; then
    tasklist //FI "PID eq $1" //NH 2> /dev/null | grep -qw "$1"
  else
    kill -0 "$1" 2> /dev/null
  fi
}

# Waits for a port to be listened on. Gives up when the deadline passes or, if
# a PID is given, when that process has gone, and shows the end of its log.
wait_port() {
  local name="$1" port="$2" deadline="$3" pid="${4:-}"
  local start=$SECONDS
  until [ -n "$(listeners "$port")" ]; do
    if [ -n "$pid" ] && ! alive "$pid"; then
      echo "$name exited before listening on $port, from $logs/$name.log:" >&2
      tail -20 "$logs/$name.log" >&2
      exit 1
    fi
    if [ $((SECONDS - start)) -ge "$deadline" ]; then
      echo "$name is not listening on $port after ${deadline}s, from $logs/$name.log:" >&2
      tail -20 "$logs/$name.log" >&2
      exit 1
    fi
    sleep 1
  done
  echo "$name up on $port"
}

for port in 8787 5175; do
  stop_port "$port"
done

# The daemon's first build compiles the ccxt package and takes minutes; the
# deadline is for that, later builds come out of the cache.
spawn "$logs/daemon.log" ./deploy/dev.sh "$@"
daemon=$spawned
spawn "$logs/frontend.log" npm --prefix frontend run dev
frontend=$spawned

wait_port daemon 8787 600 "$daemon"
wait_port frontend 5175 60 "$frontend"
echo
echo "terminal  http://localhost:5175"
echo "logs      $logs"
