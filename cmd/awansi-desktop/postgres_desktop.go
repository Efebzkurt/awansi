//go:build windows && desktop

package main

import _ "embed"

// postgresTxz is the Postgres the app carries, fetched for the build by
// deploy/fetch-postgres.sh, and postgresVersion the release it is. The
// unpacked folder is named after the version, so a build that carries a new
// one unpacks it beside the old rather than over it.
//
//go:embed pgsql/postgres-windows-x86_64.txz
var postgresTxz []byte

const postgresVersion = "16.9.0"
