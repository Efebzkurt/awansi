//go:build !windows

package localdb

import "os/exec"

func hide(*exec.Cmd) {}
