#!/usr/bin/env bash
# The Windows app and its setup, built on Windows:
#
#   ./deploy/build-desktop.sh            bin/Awansi.exe and bin/Awansi-setup.exe
#   ./deploy/build-desktop.sh release    the same, stamped with the release
#                                        number if the checkout is clean
#
# Awansi.exe carries the page and the Postgres it runs; Awansi-setup.exe
# carries Awansi.exe and installs it for the user who runs it. Both get the
# logo, a manifest and version details from deploy/winres.
set -euo pipefail
cd "$(dirname "$0")/.."

number="$(tr -d '[:space:]' < internal/version/VERSION)"
release="$number-dev"
stamp=""
if [ "${1:-}" = "release" ] && [ -z "$(git status --porcelain 2> /dev/null || echo changed)" ]; then
  release="$number"
  stamp="-X github.com/efebzkurt/awansi/internal/version.release=$number"
fi

if [ ! -d frontend/node_modules ]; then
  echo "installing the page's packages"
  npm --prefix frontend ci --no-audit --no-fund > /dev/null
fi
echo "building the page"
npm --prefix frontend run build > /dev/null

./deploy/fetch-postgres.sh

echo "building bin/Awansi.exe"
go run ./deploy/winres -name Awansi -file Awansi.exe -version "$release" \
  -icon cmd/awansi-desktop/icon.png -out cmd/awansi-desktop
go build -trimpath -tags desktop,production -ldflags "-H windowsgui $stamp" \
  -o bin/Awansi.exe ./cmd/awansi-desktop

echo "building bin/Awansi-setup.exe"
mkdir -p cmd/awansi-setup/payload
cp bin/Awansi.exe cmd/awansi-setup/payload/Awansi.exe
go run ./deploy/winres -name "Awansi setup" -file Awansi-setup.exe -version "$release" \
  -icon cmd/awansi-desktop/icon.png -out cmd/awansi-setup
go build -trimpath -tags desktop -ldflags "-H windowsgui $stamp" \
  -o bin/Awansi-setup.exe ./cmd/awansi-setup

ls -l bin/Awansi.exe bin/Awansi-setup.exe
