# Awansi

[![ci](https://github.com/Efebzkurt/awansi/actions/workflows/ci.yml/badge.svg)](https://github.com/Efebzkurt/awansi/actions/workflows/ci.yml)

A trading terminal for Hyperliquid perpetuals that runs on your own computer:
live charts, an order book ladder, and **take-profit and stop-loss levels you
drag on the chart** rather than type into a form. A Go daemon and a React page,
started with one command, answering only on `127.0.0.1`.

There is no sign-up, no server in between and no fee. Your browser wallet
approves an API wallet for your Hyperliquid account, the terminal keeps its key
encrypted in a database on your machine, and orders go from your machine
straight to Hyperliquid. An API wallet can trade but can never withdraw.

**There is no paper mode.** Every position on the chart is one Hyperliquid is
holding, every level on it is an order Hyperliquid has accepted, and anything
else is drawn as what it is: a plan, dashed, labelled *not sent*.

## Quick start

You need [Git](https://git-scm.com/), [Go](https://go.dev/dl/) 1.25 or newer,
[Node.js](https://nodejs.org/) 20 or newer and
[Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker
Engine on Linux). On Windows, run the commands below in Git Bash, which comes
with Git.

```sh
git clone <this repository's URL> awansi
cd awansi
./deploy/setup.sh      # once: writes .env.local, builds the page and the daemon
./deploy/start.sh      # then open http://127.0.0.1:8787
```

`setup.sh` checks the tools, writes `.env.local` with a newly generated master
key, installs the frontend's packages, builds the page and builds the two
binaries into `bin/`. The first run takes a few minutes; Go compiles every
dependency once.

`start.sh` starts Postgres in Docker, then the terminal. Ctrl+C stops the
terminal; the database keeps running in Docker until `docker compose stop`.

## Connecting your Hyperliquid account

The terminal opens on live market data and offers to connect. Two ways:

- **Connect with Wallet.** MetaMask, Rabby or any browser wallet. You sign one
  message that approves an API wallet named *Awansi* on your account, and the
  terminal stores that API wallet's key. Your wallet's own key never leaves the
  wallet.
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
| API wallet keys, orders, fills, your desk layout | Postgres, in the Docker volume `awansi-local_awansi-local-db` |
| The master key that encrypts the API wallet keys | `.env.local`, in the repository folder (never committed) |
| Logs, when started through `deploy/up.sh` | `var/log/` |

**Back up `.env.local`.** If the master key is lost, the stored API wallet keys
cannot be read, and you connect again; nothing on Hyperliquid is lost, since
your funds and positions are held there. `docker compose down -v` deletes the
database volume, and with it the stored keys and the order history.

## Updating

```sh
git pull
./deploy/setup.sh      # rebuilds the page and the daemon; .env.local is kept
./deploy/start.sh
```

The daemon brings the database schema up to date by itself when it starts.

## Settings

`.env.local` holds a few optional settings; `.env.local.example` explains each.

| Variable | Default | |
| --- | --- | --- |
| `AWANSI_BIND` | `127.0.0.1:8787` | where the terminal answers; loopback only |
| `AWANSI_HL_AGENT_NAME` | `Awansi` | the name of the API wallet on your account. Hyperliquid keeps one per name, so two terminals on one account need different names |
| `AWANSI_DB_PORT` | `5433` | set it in the shell before `setup.sh` if 5433 is taken; setup writes the matching database URL |

`./bin/awansid.exe -h` lists the daemon's flags. `./deploy/start.sh --auth=none`
runs the terminal with market data only, without an account.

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

- **"Docker is not running."** Start Docker Desktop, wait for it to say it is
  running, and run `./deploy/start.sh` again.
- **Port 5433 or 8787 is taken.** Set `AWANSI_DB_PORT` before `setup.sh` (on an
  existing install, change the port in `.env.local`'s database URL too), or
  `AWANSI_BIND` in `.env.local`.
- **"Hyperliquid does not list this key as an API wallet."** The key was not
  approved for that address, has expired, or was replaced by a newer one under
  the same name. Make a new one and connect again.
- **No internet.** The terminal starts anyway and reconnects to Hyperliquid by
  itself when the network is back.

## Working on it

```sh
./deploy/up.sh                       # the daemon and the Vite dev server: http://localhost:5175
go test ./...                        # the daemon
cd frontend && npm test              # the page (vitest)
cd frontend && npm run lint          # eslint
```

Tests that need Postgres run against `AWANSI_TEST_DATABASE_URL` and skip
without it; point it at a database you can throw away, for example one more
database in the Docker container. CI (`.github/workflows/ci.yml`) runs all of
these on every push, and installs and starts the terminal the way Quick start
says, on Linux.

`?as=demo` on the dev server shows the terminal with a made-up account, for
working on how positions and orders look without opening a trade.

New to the code? [docs/codebase.md](docs/codebase.md) explains why the folders
are what they are, traces one order from the button to Hyperliquid, and lists
the files to read first.

```
cmd/awansid           the daemon, and the one place it is wired together
cmd/awansictl         a developer CLI: probe Hyperliquid's streams, inspect a
                      stored key's status, count what the database holds
internal/             the daemon's packages: market data, the account, the
                      order path, the store, the HTTP server
frontend/             React and Vite; the chart is a hand-written canvas
deploy/               setup.sh, start.sh, and dev.sh and up.sh for development
docker-compose.yml    the database
docs/                 the codebase guide, the venue's risks, the roadmap
```

## License

[MIT](LICENSE). This software comes with no warranty: it places real orders
with real money, so read the Safety section and check your positions on
Hyperliquid itself.
