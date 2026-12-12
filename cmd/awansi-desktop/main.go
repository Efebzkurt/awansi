//go:build windows

// Command awansi-desktop is the terminal as a Windows app: the daemon runs
// inside this process, exactly as awansid runs it, on a Postgres the app
// carries and starts itself, and a window shows it. Nothing else is needed:
// no Docker, no browser, no terminal window.
//
// Build it with the page and the database inside:
//
//	npm --prefix frontend run build
//	./deploy/fetch-postgres.sh
//	go build -tags desktop,production -ldflags "-H windowsgui" -o bin/Awansi.exe ./cmd/awansi-desktop
//
// Settings live in %APPDATA%\Awansi\.env.local, written on the first launch;
// the database, its binaries and the window's browser data in
// %LOCALAPPDATA%\Awansi.
//
// A terminal that ran from the repo moves its ledger over once with
//
//	Awansi.exe --import path\to\awansi\.env.local
//
// which copies every row from the database that file names, and the master
// key and other settings with them, into the app's own.
//
// Closing the window hides it to the tray and the terminal keeps running:
// the daemon holds Propr's breakout entries until their level and places a
// filled entry's target and stop, and neither happens while it is stopped.
// Quit in the tray's menu stops it. A second launch brings the first window
// forward rather than starting a second daemon.
package main

import (
	"bytes"
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"html"
	"io"
	"log/slog"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/wailsapp/wails/v3/pkg/application"
	"github.com/wailsapp/wails/v3/pkg/events"
	"golang.org/x/sys/windows"

	"github.com/efebzkurt/awansi/frontend"
	"github.com/efebzkurt/awansi/internal/daemon"
	"github.com/efebzkurt/awansi/internal/desktop"
	"github.com/efebzkurt/awansi/internal/localdb"
	"github.com/efebzkurt/awansi/internal/store"
	"github.com/efebzkurt/awansi/internal/version"
)

// bind is where the daemon listens. The same address the browser version
// used, so the origins the daemon allows and the desk the account keeps are
// the ones already known. AWANSI_DESKTOP_BIND moves it, for a test beside a
// running development daemon.
const bind = "127.0.0.1:8787"

// dbPort is where the carried Postgres listens, on loopback only: beside the
// development database's 5433 rather than on it, so both can run.
// AWANSI_DESKTOP_DB_PORT moves it.
const dbPort = 5434

// noThrottle keeps the page running at full speed when the window is
// minimised or covered. A hidden Chromium page has its timers slowed to once
// a minute after a few minutes, which is what stalled the candles in a
// background browser tab; the spike measured both on 2026-12-12.
var noThrottle = []string{
	"--disable-background-timer-throttling",
	"--disable-renderer-backgrounding",
	"--disable-backgrounding-occluded-windows",
}

// icon is the logo, for the tray.
//
//go:embed icon.png
var icon []byte

// background is the page's own, so the window is not a white flash before it
// draws.
var background = application.RGBA{Red: 19, Green: 21, Blue: 26, Alpha: 255}

func main() {
	importFrom := flag.String("import", "", "the .env.local of a terminal run from the repo, whose ledger and settings to move into the app, once")
	hidden := flag.Bool("hidden", false, "start in the tray with no window, as Start with Windows does")
	quit := flag.Bool("quit", false, "tell a running Awansi to quit, as its tray's Quit does; the installer stops it this way")
	uninstall := flag.Bool("uninstall", false, "remove Awansi from this computer, as Windows' installed apps does")
	flag.Parse()

	dir, err := desktop.Dir()
	if err != nil {
		fatal("Awansi cannot find its settings folder: %v", err)
	}
	local, err := desktop.LocalDir()
	if err != nil {
		fatal("Awansi cannot find its data folder: %v", err)
	}
	// The uninstaller writes nothing to the log, which may be about to go.
	if *uninstall {
		os.Exit(removeAwansi(dir, local, slog.New(slog.NewTextHandler(os.Stderr, nil))))
	}

	logFile, err := desktop.OpenLog(filepath.Join(dir, "awansi.log"), 10<<20)
	if err != nil {
		fatal("Awansi cannot open its log in %s: %v", dir, err)
	}
	defer logFile.Close()
	logOut := io.MultiWriter(os.Stderr, logFile)
	log := slog.New(slog.NewTextHandler(logOut, nil))
	log.Info("awansi desktop starting", "version", version.String(), "settings", dir, "data", local)

	settings := filepath.Join(dir, ".env.local")
	windowFile := filepath.Join(dir, "window.json")
	saved := desktop.LoadWindow(windowFile)

	ctx, cancel := context.WithCancel(context.Background())
	stopped := make(chan struct{})

	// Set by Quit, so the window's close is a hide until then and a close
	// after.
	var quitting atomic.Bool
	var win *application.WebviewWindow
	var app *application.App
	var forward func()

	app = application.New(application.Options{
		Name:        "Awansi",
		Description: "Trading terminal",
		Icon:        icon,
		Windows: application.WindowsOptions{
			WebviewUserDataPath:           filepath.Join(local, "webview"),
			AdditionalBrowserArgs:         noThrottle,
			DisableQuitOnLastWindowClosed: true,
		},
		// One terminal at a time: the second launch exits, and the first
		// window comes forward instead.
		SingleInstance: &application.SingleInstanceOptions{
			UniqueID: "com.awansi.desktop",
			OnSecondInstanceLaunch: func(second application.SecondInstanceData) {
				if slices.Contains(second.Args, "--quit") || slices.Contains(second.Args, "-quit") {
					log.Info("asked to quit by a second launch")
					quitting.Store(true)
					app.Quit()
					return
				}
				if forward != nil {
					forward()
				}
			},
		},
	})

	opts := application.WebviewWindowOptions{
		Name:             "main",
		Title:            "Awansi",
		Width:            saved.Width,
		Height:           saved.Height,
		MinWidth:         900,
		MinHeight:        600,
		BackgroundColour: background,
		HTML:             page("Starting", "Opening the database and the feeds."),
		Hidden:           *hidden,
		// The page has menus of its own; the browser's Back, Reload, Save
		// and Print do not belong in it. A build without the production tag
		// keeps it, with Inspect, for development.
		DefaultContextMenuDisabled: true,
	}
	if saved != desktop.Fallback {
		opts.InitialPosition = application.WindowXY
		opts.X, opts.Y = saved.X, saved.Y
	}
	// Maximised at the start, unless starting in the tray: maximising a
	// window shows it, so a hidden one is maximised when first brought
	// forward instead.
	var maximiseOnShow atomic.Bool
	if saved.Maximised {
		if *hidden {
			maximiseOnShow.Store(true)
		} else {
			opts.StartState = application.WindowStateMaximised
		}
	}
	// Past application.New, this is the only Awansi running: a --quit with
	// nothing to quit has nothing left to do.
	if *quit {
		return
	}

	win = app.Window.NewWithOptions(opts)
	forward = func() {
		win.Show()
		if maximiseOnShow.Swap(false) {
			win.Maximise()
		} else if win.IsMinimised() {
			win.Restore()
		}
		win.Focus()
	}

	// Where the window was, kept for next time, and then hidden rather than
	// closed unless the app is quitting. A maximised window keeps the size it
	// had before, so restoring it goes back to that.
	win.RegisterHook(events.Common.WindowClosing, func(e *application.WindowEvent) {
		defer func() {
			if !quitting.Load() {
				e.Cancel()
				win.Hide()
			}
		}()
		next := saved
		if win.IsMaximised() {
			next.Maximised = true
		} else {
			b := win.Bounds()
			next = desktop.Window{X: b.X, Y: b.Y, Width: b.Width, Height: b.Height}
		}
		if err := desktop.SaveWindow(windowFile, next); err != nil {
			log.Warn("window position not saved", "err", err)
		}
	})

	tray := app.SystemTray.New()
	tray.SetIcon(icon)
	tray.SetTooltip("Awansi")
	tray.OnClick(func() { forward() })
	menu := app.Menu.New()
	menu.Add("Open Awansi").OnClick(func(*application.Context) { forward() })
	menu.AddSeparator()
	self, _ := os.Executable()
	menu.AddCheckbox("Start with Windows", desktop.StartWithWindows.Enabled()).OnClick(func(c *application.Context) {
		on := c.ClickedMenuItem().Checked()
		if err := desktop.StartWithWindows.Set(on, desktop.StartCommand(self)); err != nil {
			log.Error("start with windows not changed", "err", err)
			c.ClickedMenuItem().SetChecked(!on)
			return
		}
		log.Info("start with windows", "on", on)
	})
	menu.AddSeparator()
	menu.Add("Quit Awansi").OnClick(func(*application.Context) {
		quitting.Store(true)
		app.Quit()
	})
	tray.SetMenu(menu)

	scr := &screen{win: win, started: make(chan struct{})}
	app.Event.OnApplicationEvent(events.Common.ApplicationStarted, func(*application.ApplicationEvent) {
		close(scr.started)
	})
	say := scr.say

	var db *localdb.DB
	go func() {
		defer close(stopped)
		var err error
		db, err = startDatabase(ctx, settings, local, *importFrom, logOut, log, say)
		if err != nil {
			log.Error("refusing to start", "err", err)
			say("Awansi could not start", err.Error()+"\n\nIts log is "+logFile.Name()+".")
			return
		}
		pageFS, err := frontend.Page()
		if err != nil {
			say("This build has no terminal in it", err.Error())
			return
		}
		addr := bind
		if v := os.Getenv("AWANSI_DESKTOP_BIND"); v != "" {
			addr = v
		}
		err = daemon.Run(ctx, daemon.Config{
			Bind:           addr,
			Auth:           daemon.AuthLocal,
			Page:           pageFS,
			ReconcileEvery: 5 * time.Minute,
			Version:        version.String(),
			Log:            log,
			Ready: func(at string) {
				scr.open("http://" + at + "/")
			},
			// The wallet and other sites' pages, in the user's own browser.
			OpenURL: func(u string) error { return app.Browser.OpenURL(u) },
		})
		if err != nil {
			log.Error("refusing to start", "err", err)
			say("Awansi could not start", err.Error())
		}
	}()

	if err := app.Run(); err != nil {
		log.Error("app", "err", err)
	}

	// The daemon stops as it does on Ctrl+C, and the app waits for it, so the
	// ledger is closed after the last request rather than under it; then the
	// database. Here, after Run, rather than in Wails' OnShutdown: those hooks
	// are run on the window's thread, which is gone once the last window has
	// closed.
	cancel()
	select {
	case <-stopped:
	case <-time.After(10 * time.Second):
		log.Warn("the daemon did not stop within 10s")
	}
	if db != nil {
		if err := db.Stop(); err != nil {
			log.Warn("the database did not stop cleanly", "err", err)
		}
	}
	log.Info("awansi desktop stopped")
}

// removeAwansi is the uninstaller Windows' installed apps runs: it asks,
// stops a running Awansi the way its tray's Quit does, takes away the
// shortcuts and the entries Windows keeps, and deletes the program. The
// ledger and settings stay unless the user asks for them to go too, which
// is asked separately, with No as the default: they hold the master key the
// exchange keys are sealed under.
func removeAwansi(settingsDir, localDir string, log *slog.Logger) int {
	const title = "Uninstall Awansi"
	if !desktop.Ask(title, "Remove Awansi from this computer?", windows.MB_YESNO|windows.MB_ICONQUESTION) {
		return 0
	}
	in, err := desktop.ThisUser()
	if err != nil {
		desktop.Ask(title, err.Error(), windows.MB_OK|windows.MB_ICONERROR)
		return 1
	}

	// A running Awansi quits as its tray's Quit makes it, which stops the
	// database cleanly; this waits for the ports it held to come free.
	self, _ := os.Executable()
	q := exec.Command(self, "--quit")
	q.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: 0x08000000}
	_ = q.Run()
	for deadline := time.Now().Add(30 * time.Second); time.Now().Before(deadline); time.Sleep(300 * time.Millisecond) {
		if free(bind) && free(fmt.Sprintf("127.0.0.1:%d", dbPort)) {
			break
		}
	}

	wipe := desktop.Ask(title, "Delete your ledger and settings too?\n\n"+
		"They are your order history, your desk, and the master key that seals your exchange keys. "+
		"Keep them to reinstall later without connecting your exchanges again.",
		windows.MB_YESNO|windows.MB_ICONWARNING|windows.MB_DEFBUTTON2)

	if err := in.Unregister(); err != nil {
		log.Warn("uninstall left entries behind", "err", err)
	}
	done := "Awansi has been removed."
	if !wipe {
		done += "\n\nYour ledger and settings are kept in " + settingsDir + " and " + localDir + "."
	}
	desktop.Ask(title, done, windows.MB_OK|windows.MB_ICONINFORMATION)

	// Last, as this process ends: its own file cannot go while it runs.
	if err := desktop.RemoveLater(in.Dir); err != nil {
		log.Warn("program folder not removed", "err", err)
	}
	if wipe {
		for _, d := range []string{settingsDir, localDir} {
			if err := desktop.RemoveLater(d); err != nil {
				log.Warn("data not removed", "dir", d, "err", err)
			}
		}
	}
	return 0
}

// free is whether nothing listens at addr.
func free(addr string) bool {
	ln, err := net.Listen("tcp", addr)
	if err != nil {
		return false
	}
	ln.Close()
	return true
}

// startDatabase readies everything the daemon needs before it runs: the
// settings, the carried Postgres unpacked and started, the migrations, and
// the old ledger copied in when asked. It leaves AWANSI_DATABASE_URL naming
// the carried database, whatever the settings file says.
func startDatabase(ctx context.Context, settings, local, importFrom string, out io.Writer,
	log *slog.Logger, say func(title, body string)) (*localdb.DB, error) {
	if postgresTxz == nil {
		return nil, errors.New("this build carries no database: build it with -tags desktop after ./deploy/fetch-postgres.sh")
	}
	if err := desktop.EnsureSettings(settings); err != nil {
		return nil, fmt.Errorf("could not write the settings in %s: %w", settings, err)
	}
	if err := desktop.LoadEnv(settings); err != nil {
		return nil, err
	}

	port := dbPort
	if v := os.Getenv("AWANSI_DESKTOP_DB_PORT"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			port = n
		}
	}
	db := &localdb.DB{
		Bin:      filepath.Join(local, "postgres-"+postgresVersion),
		Data:     filepath.Join(local, "db"),
		Log:      filepath.Join(local, "postgres.log"),
		Port:     port,
		User:     "awansi",
		Password: os.Getenv(desktop.EnvDBPassword),
		Name:     "awansi",
		Out:      out,
	}
	if _, err := os.Stat(filepath.Join(db.Data, "PG_VERSION")); err != nil {
		say("Setting up", "Preparing the database. The first launch takes about a minute.")
	}
	if err := localdb.Unpack(bytes.NewReader(postgresTxz), db.Bin); err != nil {
		return nil, err
	}
	if err := db.Start(ctx); err != nil {
		return nil, err
	}
	log.Info("database started", "port", db.Port, "data", db.Data)

	// Migrated here rather than only by the daemon, so an import finds the
	// tables it copies into.
	st, err := store.Open(ctx, db.URL())
	if err != nil {
		_ = db.Stop()
		return nil, err
	}
	err = store.Migrate(ctx, st.DB)
	st.Close()
	if err != nil {
		_ = db.Stop()
		return nil, err
	}

	if importFrom != "" {
		say("Moving your ledger", "Copying your orders, fills and settings from "+importFrom+".")
		if err := importLedger(ctx, importFrom, settings, db.URL(), log); err != nil {
			_ = db.Stop()
			return nil, fmt.Errorf("the import from %s did not happen: %w", importFrom, err)
		}
	}

	if err := os.Setenv("AWANSI_DATABASE_URL", db.URL()); err != nil {
		_ = db.Stop()
		return nil, err
	}
	return db, nil
}

// importLedger moves a repo terminal's ledger and settings into the app's:
// every row from the database its .env.local names, then its settings (the
// master key above all, which the copied exchange keys are sealed under)
// written into the app's settings file and the environment. Settings are
// only written once the rows are in, so a refused import changes nothing.
func importLedger(ctx context.Context, from, settings, dst string, log *slog.Logger) error {
	f, err := os.Open(from)
	if err != nil {
		return err
	}
	old, err := desktop.ReadEnv(f)
	f.Close()
	if err != nil {
		return err
	}
	src := old["AWANSI_DATABASE_URL"]
	if src == "" {
		return errors.New("that file names no AWANSI_DATABASE_URL")
	}
	if old[desktop.EnvMasterKey] == "" {
		return errors.New("that file has no master key, so its exchange keys could not be read")
	}

	got, err := localdb.Import(ctx, src, dst)
	if err != nil {
		return err
	}
	args := []any{}
	for t, n := range got {
		args = append(args, t, n)
	}
	log.Info("ledger imported", args...)

	carry := map[string]string{}
	for k, v := range old {
		if strings.HasPrefix(k, "AWANSI_") && k != "AWANSI_DATABASE_URL" && !strings.HasPrefix(k, "AWANSI_DESKTOP_") {
			carry[k] = v
		}
	}
	if err := desktop.WriteSettings(settings, carry); err != nil {
		return fmt.Errorf("the rows are in, but the settings could not be written: %w", err)
	}
	for k, v := range carry {
		if err := os.Setenv(k, v); err != nil {
			return err
		}
	}
	log.Info("settings imported", "count", len(carry))
	return nil
}

// screen is what the window shows: a page of our own until the terminal is
// up, then the terminal.
//
// The window can only be pointed anywhere once the app is running, so every
// change waits for that, and in order: a message sent while the database was
// starting must not arrive after the terminal and replace it.
type screen struct {
	win     *application.WebviewWindow
	started chan struct{}
	mu      sync.Mutex
	live    bool
}

// say shows a message, unless the terminal is already showing. It does not
// wait for the window.
func (s *screen) say(title, body string) {
	go func() {
		<-s.started
		s.mu.Lock()
		defer s.mu.Unlock()
		if !s.live {
			s.win.SetHTML(page(title, body))
		}
	}()
}

// open points the window at the terminal, once the app is running.
func (s *screen) open(url string) {
	<-s.started
	s.mu.Lock()
	defer s.mu.Unlock()
	s.live = true
	s.win.SetURL(url)
}

// page is a plain screen for what the window shows before, or instead of,
// the terminal.
func page(title, body string) string {
	return `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;height:100%;background:#13151a;color:#c9ccd3;font:15px/1.5 "Segoe UI",sans-serif}
main{max-width:640px;margin:18vh auto 0;padding:0 32px}
h1{font-size:20px;font-weight:600;color:#fff;margin:0 0 12px}
p{white-space:pre-wrap;margin:0;color:#9aa0ab}
</style></head><body><main><h1>` + html.EscapeString(title) + `</h1><p>` +
		html.EscapeString(body) + `</p></main></body></html>`
}

// fatal is for a failure before there is a log or a window to report it in.
func fatal(format string, a ...any) {
	fmt.Fprintf(os.Stderr, format+"\n", a...)
	os.Exit(1)
}
