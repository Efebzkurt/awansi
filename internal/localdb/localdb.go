// Package localdb is the Postgres the desktop app carries and runs itself,
// so the terminal needs no Docker: the same server the ledger was written
// for, started from binaries the app unpacks into its own folder, listening
// on loopback only, stopped when the app quits. In development the daemon
// opens the same one, see ForApp.
//
// It runs initdb and pg_ctl as programs, with no console window of their
// own, rather than linking anything: the Postgres is the stock one, and the
// store and its migrations meet it exactly as they meet any other.
package localdb

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"net"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"
)

// DB is one Postgres server on this machine and the database the terminal
// keeps in it.
type DB struct {
	// Bin is the unpacked binaries, the folder holding bin\pg_ctl.exe.
	Bin string
	// Data is the cluster's data directory, created by the first Start.
	Data string
	// Log is the server's own log file.
	Log string
	// Port is where it listens, on 127.0.0.1 only.
	Port int
	// User and Password are the superuser initdb creates, and Name the
	// database the terminal uses.
	User, Password, Name string
	// Out takes what initdb and pg_ctl print.
	Out io.Writer

	started bool
}

// URL is the database's address, in the form the store opens.
func (d *DB) URL() string {
	u := url.URL{
		Scheme:   "postgres",
		User:     url.UserPassword(d.User, d.Password),
		Host:     net.JoinHostPort("127.0.0.1", strconv.Itoa(d.Port)),
		Path:     "/" + d.Name,
		RawQuery: "sslmode=disable",
	}
	return u.String()
}

// Start brings the server up and the database into it: initdb the first
// time, then pg_ctl start, then the database if it is not there. A server
// already running on this data directory, left by an app that did not get to
// stop it, is used as it is.
func (d *DB) Start(ctx context.Context) error {
	if d.Password == "" {
		return errors.New("the local database has no password set")
	}
	if _, err := os.Stat(filepath.Join(d.Data, "PG_VERSION")); errors.Is(err, os.ErrNotExist) {
		if err := d.initdb(); err != nil {
			return err
		}
	}

	if d.run("status", "-D", d.Data) == nil {
		d.started = true
	} else {
		if err := d.portFree(); err != nil {
			return err
		}
		opts := fmt.Sprintf("-p %d -c listen_addresses=127.0.0.1", d.Port)
		if err := d.run("start", "-w", "-t", "60", "-D", d.Data, "-l", d.Log, "-o", opts); err != nil {
			return fmt.Errorf("the local database would not start: %w; its log is %s", err, d.Log)
		}
		d.started = true
	}
	return d.ensureDatabase(ctx)
}

// Stop shuts the server down, letting open connections finish their
// statement first.
func (d *DB) Stop() error {
	if !d.started {
		return nil
	}
	d.started = false
	return d.run("stop", "-w", "-t", "30", "-m", "fast", "-D", d.Data)
}

// initdb makes a new cluster owned by User, with Password, asked for on
// every connection.
func (d *DB) initdb() error {
	if err := os.MkdirAll(filepath.Dir(d.Data), 0o700); err != nil {
		return err
	}
	pw, err := os.CreateTemp("", "awansi-pw-*")
	if err != nil {
		return err
	}
	defer os.Remove(pw.Name())
	if _, err := pw.WriteString(d.Password + "\n"); err != nil {
		pw.Close()
		return err
	}
	pw.Close()

	cmd := exec.Command(filepath.Join(d.Bin, "bin", "initdb"),
		"-D", d.Data, "-U", d.User, "--pwfile="+pw.Name(),
		"-A", "scram-sha-256", "-E", "UTF8", "--locale=C")
	if err := d.exec(cmd); err != nil {
		_ = os.RemoveAll(d.Data)
		return fmt.Errorf("could not create the local database: %w", err)
	}
	return nil
}

// ensureDatabase creates the terminal's database if the server lacks it.
func (d *DB) ensureDatabase(ctx context.Context) error {
	admin := *d
	admin.Name = "postgres"
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	conn, err := pgx.Connect(ctx, admin.URL())
	if err != nil {
		return fmt.Errorf("could not reach the local database: %w", err)
	}
	defer conn.Close(context.Background())
	var exists bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)`, d.Name).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil
	}
	_, err = conn.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{d.Name}.Sanitize())
	return err
}

// portFree refuses a port something else already holds, with a reason a
// person can act on, before pg_ctl fails with one they cannot.
func (d *DB) portFree() error {
	ln, err := net.Listen("tcp", net.JoinHostPort("127.0.0.1", strconv.Itoa(d.Port)))
	if err != nil {
		return fmt.Errorf("port %d, where the local database listens, is taken by another program", d.Port)
	}
	return ln.Close()
}

func (d *DB) run(args ...string) error {
	return d.exec(exec.Command(filepath.Join(d.Bin, "bin", "pg_ctl"), args...))
}

// exec runs one of the programs and keeps what it prints.
//
// Into a file rather than a pipe: pg_ctl start leaves the server it starts
// holding the handles it was given, and a pipe the server holds never
// closes, so waiting for its last byte would wait for as long as Postgres
// runs.
func (d *DB) exec(cmd *exec.Cmd) error {
	hide(cmd)
	out, err := os.CreateTemp("", "awansi-pg-*.txt")
	if err != nil {
		return err
	}
	defer os.Remove(out.Name())
	defer out.Close()
	cmd.Stdout, cmd.Stderr = out, out
	runErr := cmd.Run()
	printed, _ := os.ReadFile(out.Name())
	if d.Out != nil && len(printed) > 0 {
		_, _ = d.Out.Write(printed)
	}
	if runErr != nil && len(printed) > 0 {
		return fmt.Errorf("%w: %s", runErr, bytes.TrimSpace(printed))
	}
	return runErr
}
