//go:build windows && desktop

package main

import _ "embed"

// postgresTxz is the Postgres the app carries, fetched for the build by
// deploy/fetch-postgres.sh: the release localdb.Version names.
//
//go:embed pgsql/postgres-windows-x86_64.txz
var postgresTxz []byte
