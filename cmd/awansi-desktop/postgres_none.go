//go:build windows && !desktop

package main

// A build without the desktop tag carries no Postgres, as it carries no page.
var postgresTxz []byte

const postgresVersion = ""
