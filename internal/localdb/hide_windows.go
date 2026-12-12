package localdb

import (
	"os/exec"
	"syscall"
)

// createNoWindow keeps a console program started from a windowed app from
// opening a console of its own. pg_ctl starts the server through cmd.exe, so
// without it a black window would stay open for as long as Postgres runs.
const createNoWindow = 0x08000000

func hide(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: createNoWindow}
}
