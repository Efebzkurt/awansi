#!/usr/bin/env bash
# The Postgres the desktop app carries, and the one development runs on.
#
#   ./deploy/fetch-postgres.sh          Windows', which a desktop build embeds
#   ./deploy/fetch-postgres.sh here     this machine's, which deploy/dev.sh
#                                       unpacks where the app keeps its own
#
# Writes cmd/awansi-desktop/pgsql/postgres-<platform>.txz; a `-tags desktop`
# build embeds only the Windows one. The binaries are zonky's builds of
# stock Postgres, from Maven Central, and a download is refused unless it
# matches the checksum pinned here for its platform, so only a file that was
# looked at is ever used.
set -euo pipefail
cd "$(dirname "$0")/.."

version=16.9.0

platform="${1:-windows}"
if [ "$platform" = here ]; then
  case "$(uname -s)/$(uname -m)" in
    MINGW*/x86_64 | MSYS*/x86_64 | CYGWIN*/x86_64) platform=windows ;;
    Linux/x86_64) platform=linux ;;
    Darwin/x86_64) platform=darwin ;;
    Darwin/arm64) platform=darwin-arm ;;
    *)
      echo "There is no Postgres build here for $(uname -s) on $(uname -m)." >&2
      exit 1
      ;;
  esac
fi
case "$platform" in
  windows)
    artifact=windows-amd64 txz=postgres-windows-x86_64.txz
    sum=f6c6499661eb7064d2be60833e0e53621e42a880309ae5b82aa0f93eaed02df2 ;;
  linux)
    artifact=linux-amd64 txz=postgres-linux-x86_64.txz
    sum=d983cee24678490199e1684d6a93f49f84673696cb6f0db64e880a4cf233017b ;;
  darwin)
    artifact=darwin-amd64 txz=postgres-darwin-x86_64.txz
    sum=0be7111599308e8a670ae72e9512a4b902dabe3e2e0cda0539a0447a5bdacb26 ;;
  darwin-arm)
    artifact=darwin-arm64v8 txz=postgres-darwin-arm_64.txz
    sum=53b2672c602e16e4c94fb56b9aa68cc26a0bbb0df851f256f41a2cdbeccc9cb6 ;;
  *)
    echo "usage: $0 [here]" >&2
    exit 1
    ;;
esac
url="https://repo1.maven.org/maven2/io/zonky/test/postgres/embedded-postgres-binaries-$artifact/$version/embedded-postgres-binaries-$artifact-$version.jar"
out="cmd/awansi-desktop/pgsql/$txz"

if [ -f "$out.$version" ]; then
  echo "postgres $version for $platform already fetched"
  exit 0
fi

tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
echo "fetching postgres $version for $platform"
curl -sfL -o "$tmp/pg.jar" "$url"
# macOS has shasum rather than sha256sum.
if command -v sha256sum > /dev/null; then
  got="$(sha256sum "$tmp/pg.jar" | cut -d' ' -f1)"
else
  got="$(shasum -a 256 "$tmp/pg.jar" | cut -d' ' -f1)"
fi
if [ "$got" != "$sum" ]; then
  echo "checksum mismatch: got $got, want $sum" >&2
  exit 1
fi
mkdir -p "$(dirname "$out")"
if command -v unzip > /dev/null && [ -z "${AWANSI_NO_UNZIP:-}" ]; then
  unzip -o -q -d "$tmp" "$tmp/pg.jar" "$txz"
else
  # Git Bash on GitHub's Windows runners has no unzip; Windows' own tar
  # reads a zip, and is given names relative to the folder it runs in.
  (cd "$tmp" && "$(cygpath "$SYSTEMROOT")/System32/tar.exe" -xf pg.jar "$txz")
fi
mv "$tmp/$txz" "$out"
rm -f "$out".*
touch "$out.$version"
echo "wrote $out"
