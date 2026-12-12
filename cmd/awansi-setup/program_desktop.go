//go:build windows && desktop

package main

import _ "embed"

// program is the Awansi.exe this setup installs, put beside it by
// deploy/build-desktop.sh.
//
//go:embed payload/Awansi.exe
var program []byte
