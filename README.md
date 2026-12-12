# Awansi

[![ci](https://github.com/Efebzkurt/awansi/actions/workflows/ci.yml/badge.svg)](https://github.com/Efebzkurt/awansi/actions/workflows/ci.yml)

A trading terminal for Hyperliquid perpetuals that runs on your own computer:
live charts, an order book ladder, and **take-profit and stop-loss levels you
drag on the chart** rather than type into a form. A Windows app: a Go daemon,
a React page in its window, and its own Postgres, answering only on
`127.0.0.1`.

There is no sign-up, no server in between and no fee. Your browser wallet
approves an API wallet for your Hyperliquid account, the terminal keeps its key
encrypted in a database on your machine, and orders go from your machine
straight to Hyperliquid. An API wallet can trade but can never withdraw.

**There is no paper mode.** Every position on the chart is one Hyperliquid is
holding, every level on it is an order Hyperliquid has accepted, and anything
else is drawn as what it is: a plan, dashed, labelled *not sent*.

## Install

Awansi runs on Windows 10 and 11, 64-bit. It carries its own database, so
there is nothing else to install: no Docker, no Postgres.

**[Download Awansi-setup.exe](https://github.com/Efebzkurt/awansi/releases/latest/download/Awansi-setup.exe)**
and run it. Every release is on the
[releases page](https://github.com/Efebzkurt/awansi/releases).

The setup is not signed yet, so Windows SmartScreen stops it the first time:
press **More info**, then **Run anyway**. Your browser may also ask whether to
keep the file.

The setup asks once, installs Awansi for your Windows user in
`%LOCALAPPDATA%\Programs\Awansi` (no administrator), adds it to the Start menu
and the desktop, and starts it. The first start takes about 15 seconds while
the database is made; later ones take a second or two.

### Building it yourself

The download is built by this repository's CI from the tagged commit. To build
the same setup on your own machine you need [Git](https://git-scm.com/),
[Go](https://go.dev/dl/) 1.26 or newer and [Node.js](https://nodejs.org/) 20
or newer. In Git Bash, which comes with Git:

```sh
git clone <this repository's URL> awansi
cd awansi
./deploy/build-desktop.sh release    # bin/Awansi-setup.exe, a few minutes the first time
./bin/Awansi-setup.exe
```

Every push's CI run also keeps `Awansi-setup.exe` among its artifacts, and a
tag `v<version>` (the version in `internal/version/VERSION`) publishes it as a
release.

### Running it

**Closing the window does not stop Awansi.** It keeps running in the tray,
because it holds entries waiting to fill and places their target and stop
when they do. Quit it from the tray icon's menu. The same menu has **Start
with Windows**, off until you switch it on.

To remove it, use Windows' Installed apps. It asks whether to delete your
ledger and settings too; the answer that keeps them is the default.

## Connecting your Hyperliquid account

The terminal opens on live market data and offers to connect. Two ways:

- **Connect with Wallet.** MetaMask, Rabby or any browser wallet. You sign one
  message that approves an API wallet named *Awansi* on your account, and the
  terminal stores that API wallet's key. Your wallet's own key never leaves the
  wallet. The app's window has no wallet, so this opens Awansi in your
  browser, where the wallet is.
- **Paste an API wallet key.** Make an API wallet yourself on
  [app.hyperliquid.xyz](https://app.hyperliquid.xyz) under More, API, then
  paste your account's address and the API wallet's private key.

Either way, Hyperliquid only approves an API wallet for an account that holds
funds, so deposit first. Deposits and withdrawals happen on Hyperliquid's own
site; the account menu links to it.

An API wallet approved through the terminal lasts 180 days. The exchanges
dialog shows when it expires, and renews it with one signature.

## Your data, and the master key

Everything lives on your machine:

| What | Where |
| --- | --- |
| API wallet keys, orders, fills, your desk layout | the database Awansi runs, in `%LOCALAPPDATA%\Awansi\db` |
| The master key that encrypts the API wallet keys | `%APPDATA%\Awansi\.env.local` |
| The log | `%APPDATA%\Awansi\awansi.log` |

**Back up `.env.local`.** If the master key is lost, the stored API wallet keys
cannot be read, and you connect again; nothing on Hyperliquid is lost, since
your funds and positions are held there.

Coming from a terminal run from this repository with Docker? With Docker
running and before connecting an exchange in the app, move its ledger and
settings across once:

```sh
"$LOCALAPPDATA/Programs/Awansi/Awansi.exe" --import ./.env.local
```

## Updating

Download the latest
[Awansi-setup.exe](https://github.com/Efebzkurt/awansi/releases/latest/download/Awansi-setup.exe)
and run it, or, building it yourself:

```sh
git pull
./deploy/build-desktop.sh release
./bin/Awansi-setup.exe
```

Run over an installed Awansi, the setup is the update: it quits the running
one, replaces it and starts it again. The ledger and settings stay, and the
database schema is brought up to date when it starts.

## Settings

`%APPDATA%\Awansi\.env.local` holds a few optional settings. Quit Awansi from
the tray and start it again after changing one.

| Variable | Default | |
| --- | --- | --- |
| `AWANSI_HL_AGENT_NAME` | `Awansi` | the name of the API wallet on your account. Hyperliquid keeps one per name, so two terminals on one account need different names |
| `AWANSI_DESKTOP_BIND` | `127.0.0.1:8787` | where the terminal answers; loopback only |
| `AWANSI_DESKTOP_DB_PORT` | `5434` | the port of the database Awansi runs |

## What it does

**Charts a live market.** 1 minute to 1 week, range bars, candles built locally
from the trade stream and re-seeded from Hyperliquid's own. Session VWAP with
standard-deviation bands computed from quote turnover rather than the
`(h+l+c)/3` shortcut, plus indicators, drawings and several charts side by
side.

**Shows the book.** A depth ladder with sizes cumulative from the touch
outward, because that is the number that says what a market order costs.

**Trades from the chart.** Press `L`, then click where the order goes to plan a
limit order, or press `M` then `W` or `S` for a market order. A plan carries a target and a stop, 3 and
1.5 ATR away to start, and goes to Hyperliquid only when you confirm it. After
that you drag the levels where the chart says they belong: letting go of one
replaces the resting order at the exchange, and until Hyperliquid has it the
line is dashed and says *not sent*. The `i` in the header lists every shortcut.

**Keeps a record.** Order, trade and position history, a profit calendar and a
profile page, read from Hyperliquid and kept in your database.

Also: HIP-3 markets (stocks and commodities on the `xyz` dex), and Propr
challenge accounts.

## Safety

Every order reaches an exchange. What guards the path:

- **Only this machine can reach the terminal.** The daemon refuses to listen on
  anything but loopback, answers 403 to a request whose `Host` is not
  loopback (which is what stops a web page from reaching it through DNS
  rebinding), and refuses writes from any other origin.
- **No single click sends anything.** Every entry from the chart needs a key
  pressed first and a second press to send, so a stray click on a chart stays
  a stray click.
- **An order is priced against a price the daemon actually received**, and
  refused if that price is more than ten seconds old.
- **Orders nobody heard back about are settled, never resent.** The order row
  is written under its own id before Hyperliquid is called, so a double click
  or a dropped response cannot place a second order. A background pass asks
  Hyperliquid what happened to every order still unanswered.
- **A key that can withdraw is refused.** Only an API wallet is held, and an
  account's own key is a refusal, not a warning.
- **Every number is re-derived by the daemon** against the market's own tick,
  step and minimum size. What the browser sends is what it drew, not what gets
  traded.
- **Keys are sealed per row.** Each stored key has its own data key, wrapped
  under the master key and bound to the row it was written for, so a copied
  row fails to decrypt rather than opening under the wrong account.

**Brackets are not atomic.** A target and a stop are position orders, placed
after the entry fills, and between the fill and those landing the position has
no stop. A failure is reported loudly, but the window is real.

See [docs/venue-risks.md](docs/venue-risks.md) for where Hyperliquid and this
terminal disagree, and for its per-IP request limits.

## Troubleshooting

- **"Awansi could not start" because 8787 is taken.** Something else is on
  the port, often the development daemon from `deploy/up.sh`. Stop it, or set
  `AWANSI_DESKTOP_BIND` in `.env.local`.
- **The setup says WebView2 is missing.** An older Windows 10 may not have
  the browser engine the window draws with. Install it from the page the
  setup opens, then run the setup again.
- **Connect with Wallet opens your browser.** The window has no wallet
  extensions, so Awansi opens itself in your browser, on the same address,
  where MetaMask or Rabby is. Connect there and come back to the window.
- **"Hyperliquid does not list this key as an API wallet."** The key was not
  approved for that address, has expired, or was replaced by a newer one under
  the same name. Make a new one and connect again.
- **No internet.** The terminal starts anyway and reconnects to Hyperliquid by
  itself when the network is back.

## Working on it

Development runs in a browser, so changes can be seen and driven before they
ship in the app. You need Go and Node.js, and nothing else: no Docker. The
development daemon runs on the app's own Postgres, ledger and settings, and
starts that Postgres itself when the app is not running, so what you try is
the account the app trades. On a machine that has never run the app, the
first start sets them up, with a new master key in the app's settings file.

```sh
./deploy/setup.sh                    # once: fetches Postgres, builds the page and the daemon
./deploy/up.sh                       # the daemon and the Vite dev server: http://localhost:5175
go test ./...                        # the daemon
cd frontend && npm test              # the page (vitest)
cd frontend && npm run lint          # eslint
```

The development daemon uses port 8787, as the app does: quit the app from the
tray first. Tests that need Postgres run against `AWANSI_TEST_DATABASE_URL`
and skip without it. `go run ./deploy/testdb` prints one: an `awansi_test`
database in the app's Postgres, beside the ledger and never in it, created if
it is missing, while the app or `up.sh` has that Postgres running:

```sh
AWANSI_TEST_DATABASE_URL="$(go run ./deploy/testdb)" go test ./...
```

CI (`.github/workflows/ci.yml`)
runs all of these on every push, runs `setup.sh` on Linux, and builds the
Windows app and its setup on Windows.

`?as=demo` on the dev server shows the terminal with a made-up account, for
working on how positions and orders look without opening a trade.

New to the code? [docs/codebase.md](docs/codebase.md) explains why the folders
are what they are, traces one order from the button to Hyperliquid, and lists
the files to read first.

```
cmd/awansid           the daemon's command: its flags, then internal/daemon,
                      the one place the server is wired together
cmd/awansi-desktop    the terminal as a Windows app: the daemon in a window
cmd/awansi-setup      its installer, which carries it
cmd/awansictl         a developer CLI: probe Hyperliquid's streams, inspect a
                      stored key's status, count what the database holds
internal/             the daemon's packages: market data, the account, the
                      order path, the store, the HTTP server
frontend/             React and Vite; the chart is a hand-written canvas
deploy/               build-desktop.sh for the app, and setup.sh, dev.sh and up.sh
                      for development
docs/                 the codebase guide, the venue's risks, the roadmap
```

## License

[MIT](LICENSE). This software comes with no warranty: it places real orders
with real money, so read the Safety section and check your positions on
Hyperliquid itself.
