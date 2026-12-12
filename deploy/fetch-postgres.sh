#!/usr/bin/env bash
# The Postgres the desktop app carries, fetched once for a build.
#
#   ./deploy/fetch-postgres.sh
#
# Writes cmd/awansi-desktop/pgsql/postgres-windows-x86_64.txz, which a
# `-tags desktop` build embeds. The binaries are zonky's builds of stock
# Postgres for Windows, from Maven Central, and the download is refused
# unless it matches the checksum pinned here, so a build only ever carries
# the file that was looked at.
set -euo pipefail
cd "$(dirname "$0")/.."

version=16.9.0
sum=f6c6499661eb7064d2be60833e0e53621e42a880309ae5b82aa0f93eaed02df2
url="https://repo1.maven.org/maven2/io/zonky/test/postgres/embedded-postgres-binaries-windows-amd64/$version/embedded-postgres-binaries-windows-amd64-$version.jar"
out=cmd/awansi-desktop/pgsql/postgres-windows-x86_64.txz

if [ -f "$out.$version" ]; then
  echo "postgres $version already fetched"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo "fetching postgres $version for Windows"
curl -sfL -o "$tmp/pg.jar" "$url"
got="$(sha256sum "$tmp/pg.jar" | cut -d' ' -f1)"
if [ "$got" != "$sum" ]; then
  echo "checksum mismatch: got $got, want $sum" >&2
  exit 1
fi
mkdir -p "$(dirname "$out")"
if command -v unzip > /dev/null && [ -z "${AWANSI_NO_UNZIP:-}" ]; then
  unzip -o -q -d "$tmp" "$tmp/pg.jar" postgres-windows-x86_64.txz
else
  # Git Bash on GitHub's Windows runners has no unzip; Windows' own tar
  # reads a zip, and is given names relative to the folder it runs in.
  (cd "$tmp" && "$(cygpath "$SYSTEMROOT")/System32/tar.exe" -xf pg.jar postgres-windows-x86_64.txz)
fi
mv "$tmp/postgres-windows-x86_64.txz" "$out"
rm -f "$out".*
touch "$out.$version"
echo "wrote $out"
