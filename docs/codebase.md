# Awansi codebase documentation

How this codebase is built and how to read it, in order, for a developer
joining the project, and for anyone using it to learn Go and Gin. It explains why the
folders are what they are, walks one request end to end, and points at the
files worth reading first. Every path is relative to the repo root.

This file is the source. A designed copy for reading on any device is
published as an artifact, rebuilt from this file by `docs/page/build.mjs`.
In VS Code, the Markdown preview (`Ctrl+Shift+V`) renders it too.

Line numbers are correct as of this writing and drift as the code changes;
the function named beside each one is the stable part. When you change
something this guide describes, update it in the same commit.

Contents:

0. Go project basics you need first
1. What this program is, in trading words
2. The big picture: why the folders are what they are
3. The reading path, stage by stage
4. Deep dive: the order path, `POST /api/orders`
5. The database
6. Go and Gin concepts index
7. Exercises

---

## 0. Go project basics you need first

Read this before any code. The folder layout only makes sense once you know
these rules.

### 0.1 A module is the whole repo

`go.mod` at the root says:

```
module github.com/efebzkurt/awansi
```

That string is the **import path prefix** for every package in the repo. So
the folder `internal/server` is imported as:

```go
import "github.com/efebzkurt/awansi/internal/server"
```

It does not have to exist on GitHub. It is just a name.

### 0.2 A folder is a package

In Go, **one directory = one package**. Every `.go` file in
`internal/server/` starts with `package server`, and together they are one
unit. Files in the same package:

- can see each other's **unexported** names (lowercase: `writeErr`,
  `handlePlaceOrder`, `s.trading`),
- are compiled together, so there is no "import" between them.

That is why `internal/server/` has 62 files, tests included: they are all one package, split
by topic (`orders.go`, `auth.go`, `session.go` ...). Methods on `*Server` are
spread across many of those files. When you read `s.markPrice(...)` in one
file, the definition can be in any other file in the same folder. Use
**F12 (Go to Definition)** in VS Code to jump; the Go extension (gopls) makes
this instant.

Capitalised names (`Server`, `New`, `Handler`) are **exported**: other
packages can use them. Lowercase names are private to the package.

### 0.3 `package main` is a program; everything else is a library

A package named `main` with a `func main()` builds into an **executable**.
Any other package is a library that executables import.

### 0.4 `cmd/` holds one folder per executable

This is a Go community convention (not a compiler rule): each program the
repo produces gets its own folder under `cmd/`, and the folder name becomes
the binary name.

```
go build ./cmd/awansid      ->  produces a binary called awansid
go build ./cmd/awansictl    ->  produces a binary called awansictl
```

You can see both being built in `deploy/setup.sh`, step 4. A third,
`cmd/awansi-desktop`, is the terminal as a Windows app, and a fourth,
`cmd/awansi-setup`, installs it; they are described after these two.

### 0.5 Why there are two: `awansid` and `awansictl`

The names follow an old Unix naming habit:

| Suffix | Means | Famous examples | Here |
|---|---|---|---|
| `d` | **daemon**: a long-running server process | `sshd`, `httpd`, `containerd` | `awansid` |
| `ctl` | **control**: a small CLI you run by hand to inspect or poke things | `systemctl`, `kubectl`, `journalctl` | `awansictl` |

**`cmd/awansid` is the product.** It is the server that runs on the user's own
machine while they trade: it serves the HTTP API, the websockets and the built
frontend on `127.0.0.1`, and talks to Hyperliquid. When you open the
terminal in a browser, you are talking to `awansid`. It is thin: the
server itself is the package `internal/daemon`, so that the desktop app can
run the same server inside its own process. Files:

- `cmd/awansid/main.go`: flag parsing, the version, Ctrl+C, then
  `daemon.Run`.
- `internal/daemon/daemon.go`: `Run(ctx, Config)`, wiring every part
  together, starting the HTTP server, graceful shutdown.
- `internal/daemon/auth.go`: the extra wiring for the account (database,
  encryption keyring, the account hub, the origins a write may come from).
  Reads `AWANSI_*` environment variables.
- `internal/daemon/daemon_test.go`: tests for the startup refusals.
- `internal/version/VERSION`: the version number, embedded into every
  binary that runs the terminal, read by `internal/version`.

**`cmd/awansi-desktop` is the same server as a Windows app.** It calls
`daemon.Run` inside its own process, with the page built into the binary
(`frontend.Page`), on a Postgres it carries and runs itself
(`internal/localdb`), and opens a window on it with Wails. No Docker, in the
app or in development: `awansid -app-db`, which `deploy/dev.sh` runs, opens
the same database and settings the app does (`localdb.ForApp`). Its
files build on Windows only (`//go:build windows`), and it carries the page
and the database only when built with `-tags desktop`, after
`deploy/fetch-postgres.sh` has fetched the Postgres binaries. What it keeps
on disk (`%APPDATA%\Awansi` for its settings file, log and window position,
`%LOCALAPPDATA%\Awansi` for the database) is `internal/desktop`, which has
no window code and is tested on every OS. `Awansi.exe --import <.env.local>`
moves a repo terminal's ledger and settings into the app once
(`localdb.Import`).
Closing the window hides it to the tray and the daemon keeps running;
the tray's Quit, or `Awansi.exe --quit`, stops it. A second launch brings
the first window forward (Wails' single instance lock), and `--hidden`
starts in the tray, as the tray's Start with Windows does.
The window is a WebView2 with no wallet extensions, and a link it opened
itself would land in a bare popup, so the app gives the daemon
`Config.OpenURL`, and with it the route `POST /api/desktop/open`
(`server/desktop.go`, registered only then): in the window, the page
(`shared/lib/desktop.js`) sends Connect with Wallet and every link to
another site to the user's own browser through it.

**`cmd/awansi-setup` installs it.** `Awansi-setup.exe` carries
`Awansi.exe` and puts it in `%LOCALAPPDATA%\Programs\Awansi` for the
Windows user who runs it, with no administrator: Start menu and desktop
shortcuts, and an entry in Installed apps whose uninstaller is
`Awansi.exe --uninstall`. Run over an older version, it is the update: it
stops the running one with `--quit` and replaces the file. The steps
themselves are `desktop.Install`, tested in folders and a registry key of
the test's own. `deploy/build-desktop.sh` builds both programs, after
`go run ./deploy/winres` has written each one's icon, manifest and version
details beside its `main.go` as a `.syso` (`internal/winres`), which
`go build` links in.

**`cmd/awansictl` is a developer and operator tool.** It does not serve
anything. You run it once, it prints an answer, it exits. Commands
(see `usage()` in `cmd/awansictl/main.go`):

| Command | What it does | File |
|---|---|---|
| `awansictl probe streams` | subscribes to each Hyperliquid public websocket stream and reports whether data actually arrives; saves frames for golden tests | `probe.go` |
| `awansictl probe feeds` | opens one live BTC feed for 14 s and reports candles, books, quotes | `feeds.go` |
| `awansictl cred [--venue hyperliquid] [--status ok]` | shows or repairs the account's exchange key status in the database | `cred.go` |
| `awansictl counts` | how many orders, fills, users, keys the database holds | `main.go` |

Why separate binaries instead of one with modes? Different jobs, different
lifetimes. The daemon must be small, safe and always running; the CLI does
risky one-off things (like editing a credential row) that should never be
reachable over HTTP. `cmd/awansictl/cred.go` says so in its comment:
"Deliberately not a route". Both are thin and import the same `internal/`
packages, so they share all the real logic.

`deploy/setup.sh` builds both binaries into `bin/`, so the CLI is there
beside the daemon whenever the terminal is.

**Lesson for your own projects:** keep `main` packages thin. They parse
flags, build objects, and call into libraries. All the logic lives in
`internal/`, which is what makes it testable and shareable between binaries.

### 0.6 `internal/` is enforced by the compiler

Any package under a folder named `internal` can **only be imported by code
inside the parent of that folder**. So `internal/server` can be imported by
`cmd/awansid`, but not by some other project on GitHub. This is a real
compiler rule, and it is how a Go repo says "these are not a public API".

### 0.7 Tests live beside the code

`foo.go` is tested by `foo_test.go` in the same folder. `go test ./...` runs
every test in the module. Test files are only compiled during `go test`, so
they can define fakes and helpers that never ship.

---

## 1. What this program is, in trading words

Awansi is a browser trading terminal for **perpetual futures** ("perps") on
the **Hyperliquid** exchange. Knowing a few words makes the code readable:

| Word | Meaning |
|---|---|
| venue | an exchange. Here, almost always Hyperliquid |
| symbol | a market, like `BTCUSDC`, or `XYZ:TSLAUSDC` for one on a builder exchange |
| builder exchange / dex | a list of perps someone else deploys on Hyperliquid (HIP-3), with its own margin account. The terminal serves `xyz`: shares, indices, commodities, currencies |
| perp | a futures contract with no expiry; you go long or short with leverage |
| mark price | the venue's fair price for a market, used to size and protect orders |
| tick size | the smallest price step a market allows |
| step size / lot | the smallest quantity step |
| notional | qty x price, the dollar size of a position |
| leverage | how many times your margin the position is |
| reduce-only | an order that may only shrink a position, never open one |
| TP / SL | take-profit and stop-loss: orders that close a position at a level |
| bracket, legs | the TP and SL orders attached to an entry |
| coid | client order id: an id the browser invents, so a retry is recognisable |
| fill | a trade that actually happened |
| ledger | this side's own record of every order (the `orders` table) |
| reconcile | asking the venue what really happened and fixing our record |
| agent / API wallet | a key that may trade for the user but never withdraw |

Two run modes, both on loopback only (see `README.md`):

- `--auth=local` (default): the terminal with its owner's account, Postgres,
  trading. There is no sign-in: the daemon answers only on `127.0.0.1` and
  attaches its one account to every request.
- `--auth=none`: no account, no database, public market data only. Good for
  reading the feed code.

---

## 2. The big picture: why the folders are what they are

### 2.1 The one idea

Awansi sits **between three outside worlds** and moves information between
them:

```
            +-------------------+
            |  the browser      |   React app, one websocket per tab
            +---------+---------+
                      |  HTTP + websocket
                      v
   +------------------------------------------+
   |               awansid                    |
   |                                          |
   |   edges ----> decisions ----> edges      |
   |                                          |
   +------+----------------------------+------+
          |                            |
          v                            v
 +-----------------+         +-------------------+
 |  Hyperliquid    |         |  Postgres         |
 |  (the venue)    |         |  (our own record) |
 +-----------------+         +-------------------+
   plus two smaller ones: CoinGecko (coin logos and ranks), Propr (challenge accounts)
```

Every folder in `internal/` answers one of two questions:

1. **"How do I talk to outside world X?"** These are the *edges*. Each one
   knows the protocol of one world and nothing about the others.
2. **"What should happen?"** These are the *decisions*. They know the
   rules of trading and of this product, and nothing about protocols.

If you remember only one thing: **edges translate, the middle decides, and
the middle never imports an edge directly.** It goes through an interface.
That one rule explains most of the folder structure.

### 2.2 The folders sorted into rings

The same folders as the map below, grouped by **role** instead of
alphabetically. Dependencies point inward: an outer ring may import an inner
one, never the reverse.

```
RING 4: wiring (outermost)
  cmd/awansid  cmd/awansictl  cmd/awansi-desktop  cmd/awansi-setup
  internal/daemon
      builds every object, connects them, starts things. No logic.

RING 3: edges, one per outside world
  internal/server            <-> the browser       (Gin, HTTP, websocket)
  internal/exchange/hyperliquid, exchange/wsconn, httpx
                             <-> Hyperliquid public data, and signing
  internal/exchange/hyperliquid/trader
                             <-> one user's Hyperliquid account: orders,
                                 settings, balance, where the browser reads it
  internal/exchange/propr    <-> one Propr challenge account
  internal/exchange/coingecko <-> CoinGecko
  internal/store             <-> Postgres
  internal/iconstore         <-> the local disk

RING 2: use cases, "what happens when..."
  internal/trading       ...the user places, closes, amends, cancels, protects
  internal/credentials   ...the user connects, verifies, forgets an exchange key
  internal/account       ...the daemon reads or settles the account
  internal/armed         ...an entry waiting to fill needs its bracket
  internal/feed          ...a tab wants a market's candles, book and trades
  internal/exchange      the interfaces: Market (public) lets feed reach a venue,
                         Trader (signed) lets account, trading, credentials
  internal/exchange/venues   builds each venue's Market and Trader
  internal/exchange/orderkit order rules every venue's trader shares

RING 1: the core, pure rules and vocabulary (innermost)
  internal/domain    the nouns: Venue, Symbol, Order, Position, Interval ...
  internal/trade     the rules a ticket must pass, as a pure function
  internal/refusal   the kinds of "no"
  internal/book      the order book, and when to stop trusting it
  internal/candles   folding trades into bars
  internal/secrets   sealing keys at rest (crypto, the master key)

TOOLBOX: small generic pieces anyone may use
  internal/pool  ttlcache  ratelimit  backoff
```

What this buys you, concretely:

- **Gin could be replaced** by another router by rewriting `internal/server`
  alone. `trading` would not notice, because it never imports `net/http` or
  Gin (`internal/refusal/refusal.go` explains this was a deliberate change).
- **The rules are testable with no network.** `trade.Validate` takes plain
  values. `trading.Service` takes interfaces, so tests pass fakes
  (`internal/trading/deps.go`). Frame decoders are pure functions fed
  captured bytes (`internal/exchange/wsconn` comment: "lets three venues'
  message formats be tested from captured bytes with no socket involved").
- **A second exchange could be added** as a new folder under `exchange/` that
  implements `exchange.Market` and `exchange.Trader`, plus a case each in
  `exchange/venues`. Nothing in `feed`, `account`, `trading`, `credentials` or
  `server` changes. Section 2.7 has the checklist. (The code used to carry more venues; that is
  why `domain.Venue` still exists with only one value. See
  `internal/domain/venue.go`.)

The names you may hear for this shape: *layered architecture*, *hexagonal
architecture* or *ports and adapters*, *clean architecture*. The interfaces
are the "ports", the edge packages are the "adapters". This repo doesn't use
those words anywhere; it just follows the rule.

### 2.3 Two separate data flows: public and private

The second big idea. Market data and account data are kept in **different
folders on purpose**, and they never mix. `internal/daemon/daemon.go` says so:
"Market data is public, so one set of adapters is shared by every feed and
every user; the private half lives in internal/account, keyed by user id, and
the two never mix."

```
PUBLIC (same for every user, so share it)
  Hyperliquid public websocket
     -> exchange/wsconn        keeps the socket open, reports gaps
     -> exchange/hyperliquid   decodes frames into domain types
     -> feed                   one Feed per (venue, symbol), shared by all tabs
                               plus Boards: every market's last price
     -> server/session*.go     pushes to each tab that subscribed

PRIVATE (per user, must never leak to another)
  Hyperliquid signed API (orders, and reads for a decision)
     -> exchange/hyperliquid/trader   signs with the user's agent key
     -> account                one Account per (user, venue): the ledger,
                               the reconciler, brackets on fills
     -> store                  persists first, then notifies
     -> server/session*.go     tells that user's tabs where to read the
                               account, and the daemon's own notices
  Hyperliquid's account socket, read by the BROWSER, from its own IP
     -> frontend/src/features/account/hyperliquid/   a port of the Go
                               reading (golden test: server/hlgolden_test.go)
     -> POST /api/account/:venue/observed    "this order ended or filled";
                               the daemon asks the venue, never the tab
```

Why split them?

- **Cost.** Hyperliquid limits connections *per IP*: ten websockets, thirty
  new ones a minute (`internal/exchange/hyperliquid` doc comment). If ten
  tabs and charts watch BTC, it has to be one socket, not ten. That's why `feed` shares
  and `pool` exists.
- **Safety.** Private data is keyed by user id everywhere. `internal/store`
  says: "A row is never fetched by its own id alone, the user id is always in
  the WHERE clause". Keeping the private flow in its own packages makes that
  rule easy to check.
- **Different lifetimes.** The public adapter is built once and shared by
  everyone. A trader is built per user from their key, and holds things about
  their account: its nonces, its open orders, its settings. Both talk to
  Hyperliquid's own API directly, with no exchange library in between.

Both flows use the same `pool` shape (`internal/pool` header: feed.Registry
and account.Hub "arrived at the same shape"), which is why `pool` sits in the
toolbox and not inside either one.

### 2.4 Why each folder exists, one line each

The "why separate" column is mostly taken from each package's own doc
comment. Open the package's main file and read the comment above `package`
to see the full reason.

| Folder | The question it answers | Why it is its own package |
|---|---|---|
| `cmd/awansid` | how is the server started from a terminal? | Go convention: one folder per binary; flags and Ctrl+C only |
| `cmd/awansi-desktop` | how does the server run as a Windows app? | the only package that imports Wails; Windows only |
| `cmd/awansi-setup` | how does the app get onto a computer? | the installer is its own small program that carries the app |
| `daemon` | how is the server assembled and run? | two programs run it: `awansid`, and the desktop app inside its own process |
| `desktop` | what does the desktop app keep on disk, and where is it installed? | no window code, so it builds and is tested on every OS; its Windows parts (Start with Windows, the install) behind build tags |
| `winres` | what icon and manifest does a Windows program carry? | a build step, not part of any program; tested by reading its output back |
| `localdb` | how does the desktop app run its own Postgres? | the stock server driven through initdb and pg_ctl, so the store meets it exactly as it meets any other; the daemon opens the same one in development |
| `version` | what version is this? | every binary that runs the terminal says the same number |
| `cmd/awansictl` | how does a developer probe or repair things? | risky one-off actions must not be HTTP routes |
| `server` | how does the browser talk to us? | the only package that knows Gin; it reads a request, calls a use case, writes the answer |
| `trading` | what happens to an order? | lifted out of HTTP handlers so the rules read top to bottom and are testable |
| `trade` | is this ticket a valid order? | pure function; "the only thing standing between a bug in the frontend and a real order is this file" |
| `refusal` | what kind of "no" is this? | so use cases don't speak HTTP status codes |
| `credentials` | what happens to an exchange key over its life? | was duplicated across two handlers; now decided once |
| `account` | what does the ledger know about this user's account, and is it true? | private, per user; "persist, then fan out" and "admit the gap" |
| `armed` | has a resting entry with a bracket just filled? | no tab may be open when it does, and no account socket is held to hear it; asks the venue only when the trades reach the level |
| `feed` | what are the candles, book, trades for a market? | public, shared; one socket per market, every timeframe off it |
| `exchange` | what can a venue do? (interfaces only) | keeps `feed`, `account` and `trading` from importing a venue package directly |
| `exchange/hyperliquid` | how do Hyperliquid's messages look, and how is an action signed? | all venue quirks in one place (no tick size, per-IP limits, msgpack signing ...) |
| `exchange/hyperliquid/trader` | how is one user's account read and traded? | per user and private; built from their key by `venues` |
| `exchange/propr` | how is a Propr challenge account read and traded? | Propr is a prop firm on Hyperliquid's markets: its market data is Hyperliquid's under Propr's name, its account is relayed by the daemon, and it is open to the terminal's account |
| `exchange/orderkit` | which protective legs does a change replace? | the same rule on every venue, so it is written once |
| `exchange/wsconn` | how do we keep a websocket alive and honest? | reconnects are routine; gaps must be reported, not hidden |
| `exchange/venues` | which adapters does this build serve? | keeps the import graph a tree: the interface, the venue and the builder are three separate packages |
| `exchange/coingecko` | what's this coin called, ranked, its logo? | an unrelated outside world; failing costs nothing else |
| `domain` | what are the nouns? | shared by everyone; imports almost nothing, so no cycles |
| `book` | is the local order book still the venue's book? | the hard rule ("resync rather than continue") deserves isolation |
| `candles` | how are trades folded into bars? | display only; the doc says not to trust it for decisions |
| `store` | how is everything saved? | the only package that writes SQL; the tenant boundary at the SQL layer |
| `secrets` | how are exchange keys sealed at rest? | crypto in one small, auditable place |
| `pool` | how do we share one expensive connection per key? | used by both `feed` and `account` |
| `ttlcache` | how do we cache a slow upstream per key? | written three times before it existed |
| `httpx` | how do we do one capped JSON round trip to a venue? | "three near-identical copies of this existed before it did" |
| `ratelimit`, `backoff`, `iconstore` | small single jobs | too small to belong to anyone, used by several |

### 2.5 The structure grew; it was not planned up front

Look at how many of those comments say "it grew inside X" or "three copies
existed before". That's the most useful lesson here for your own projects:

- `trading/place.go`: "This was the middle two hundred lines of
  handlePlaceOrder".
- `credentials`: "It grew inside the server's exchange handlers".
- `refusal`: "The order path used to carry HTTP statuses directly".
- `httpx`, `ttlcache`: written several times before being extracted.
- `server/server.go`: "The Python this replaces used server-sent events".

The project started small (a single-user chart, still available as
`--auth=none`), and packages were **extracted** when one of three things
happened:

1. **The same code appeared a third time** (`httpx`, `ttlcache`, `pool`).
2. **Something could not be tested** where it was (`trading`, the
   interfaces in `trading/deps.go`: "there was no way to ask this package a
   question about an order without a Postgres ... and a live exchange key").
3. **A layer knew about something it shouldn't** (`refusal`: rules
   speaking HTTP).

So don't design 30 packages on day one. Start with `cmd/yourapp/main.go`
and a few packages, and split when one of those three pains shows up.

### 2.6 Why not the layouts you may have seen elsewhere

**MVC style** (`controllers/`, `models/`, `services/`, `utils/`): common in
Rails, Django, Express and Spring. Go style prefers **packages named after
what they provide**, not what kind of code they hold. A package called
`models` gets imported by everything and imports everything, which is how
Go import cycles happen (the Go compiler forbids cycles). Here, the "models"
are `domain`, the "controllers" are `server`, the "services" are `trading`,
`credentials` and `account`, but each has a name that says what it's *about*.

**`pkg/` folder** (from the popular `golang-standards/project-layout`
repo): `pkg/` means "code other projects may import". Awansi is a product,
not a library, so everything is in `internal/` and the compiler guarantees
nobody outside can depend on it.

**Flat** (every file in the root `package main`): fine for a small tool.
Here it would mix Gin, SQL, crypto and trading rules in one namespace, and
nothing could be tested without the rest.

### 2.7 Where would new code go?

A decision guide you can use when reading or changing the code:

| You want to... | Put it in |
|---|---|
| add an HTTP endpoint | handler in `server/<topic>.go`, route in `server/routes.go` (right group!) |
| add a trading rule | `trade/validate.go` if pure; `trading/` if it needs account state |
| add a new kind of order action | a new file in `trading/`, a thin handler in `server/` |
| talk to a new outside service | a new edge package; give the use case an interface for it |
| add a new exchange | see "Adding an exchange" just below |
| store something new | a migration in `store/migrations/`, queries in `store/` |
| add a shared noun (a new type) | `domain/` |
| a helper used in 3+ places | its own small package in `internal/` |
| a one-off ops command | a subcommand in `cmd/awansictl`, never an HTTP route |

#### Adding an exchange

Everything outside `internal/exchange` talks to a venue through two
interfaces, so a new exchange is new code in one place. Hyperliquid is the
worked example of each step.

1. **The name.** Add the venue to `internal/domain/venue.go`.
2. **Public data.** A package `internal/exchange/<venue>/` implementing
   `exchange.Market` (`internal/exchange/market.go`): the listing, candles,
   the book and trades, and the websocket specs `feed` opens. Pure frame
   decoders, tested from captured bytes in `internal/exchange/testdata`.
   Example: `internal/exchange/hyperliquid/`.
3. **Signing and orders.** A package `internal/exchange/<venue>/trader/`
   implementing `exchange.Trader` (`internal/exchange/trader.go`): every read
   and write on one user's account. Put `var _ exchange.Trader = (*Trader)(nil)`
   at the top, and the compiler lists what is missing. Shared rules come from
   `internal/exchange/orderkit` rather than being copied. A request the trader
   turns down itself, before sending anything, comes back as an
   `exchange.Declined`, which the order path answers as the request's fault
   (400) rather than the venue's (502).
   Example: `internal/exchange/hyperliquid/trader/`.
4. **Wiring.** One case in each of `venues.All`, `venues.Tradable` and
   `venues.Trader` (`internal/exchange/venues/venues.go`).
5. **Tests that pin the wire.** A fake of the venue's API that records what
   is sent, as `hyperliquid/trader/hyperliquid_fake_test.go` does, and
   signatures or request bodies the real venue has accepted, kept as goldens,
   as `internal/exchange/testdata/hyperliquid__signed_actions.json` is.
6. **The real thing.** Drive it against the live venue before calling it
   done; CLAUDE.md says how.

Nothing in `feed`, `account`, `trading`, `credentials` or `server` changes.

A venue whose account a browser cannot read itself (its socket wants the key
in a header) also implements `exchange.Streamer`. The account then runs the
trader's stream beside the reconciler (`account/events.go` `run`), and the
tab is sent the account as it stands and everything after
(`server/session_relay.go`) instead of an `account_source` frame.
`internal/exchange/propr` is the example; it also shows a venue with no
market data of its own, which serves Hyperliquid's under its name.

### 2.8 The folder map

The full list, for reference. `README.md` has a shorter version of this map
under "Working on it".

```
cmd/
  awansid/        THE SERVER's command: flags, version, Ctrl+C, then daemon.Run.
  awansictl/      developer CLI: probe streams, probe feeds, cred, counts.
  awansi-desktop/ the terminal as a Windows app: daemon.Run in a Wails window.
  awansi-setup/   its installer: Awansi.exe inside, put in place for this user.

internal/
  daemon/         the server assembled: Run wires everything and starts HTTP
  desktop/        the desktop app's folder, settings file, log, window position
  localdb/        the Postgres the desktop app carries: unpack, initdb, start, stop, import
  winres/         a Windows program's icon, manifest and version, as a .syso
  version/        the version number every binary answers with
  server/         Gin layer: routes, middleware, handlers, websocket sessions (62 files)
  trading/        the order path with no HTTP: place, close, amend, cancel, protect
  trade/          pure validation rules for a ticket (no IO at all)
  account/        one user's account as the daemon sees it: hub, ledger, reconcile, brackets
  armed/          watches entries waiting to fill against the trade feed
  feed/           public market data: one feed per symbol, boards of all tickers
  exchange/       the Market and Trader interfaces, and the venues behind them
    hyperliquid/    Hyperliquid: market data, signing, the /exchange client
      trader/       one user's Hyperliquid account: orders, settings, reads
    propr/          Propr: one challenge account, relayed by the daemon
    orderkit/       order rules every venue's trader shares
    wsconn/         websocket connection helper
    venues/         the list of venues this build carries
    coingecko/      coin names, ranks, logos for the watchlist
  domain/         core types shared by everyone: Venue, Symbol, Order, Position, Interval
  store/          Postgres: database/sql + pgx driver, raw SQL, migrations/*.sql
  secrets/        master key, keyring, encrypting exchange keys at rest
  credentials/    connect, verify and forget an exchange key
  pool/           generic "one live thing per key, refcounted" (used by feed and account)
  ttlcache/       generic TTL cache that serves stale data on error
  refusal/        typed errors: what kind of "no" (Invalid, Conflict, Upstream ...)
  ratelimit/  backoff/  httpx/  iconstore/  candles/  book/

deploy/           build-desktop.sh (the Windows app and its setup, which is how
                  Awansi is used), fetch-postgres.sh (the database it carries,
                  and this machine's for development), winres/ (go run: their
                  icons); setup.sh, dev.sh and up.sh (working on it), env.sh
                  (how dev.sh builds the daemon), testdb/ (go run: a test
                  database beside the ledger)
docs/             roadmap.md, venue-risks.md, this file
frontend/         React + Vite UI; its one Go package, page.go, carries the
                  built page inside the desktop binary (-tags desktop)
.github/workflows/ci.yml  on every push: both suites against a throwaway Postgres,
                  setup.sh and its daemon on Linux, the Windows app and its
                  setup on Windows, setup.sh under macOS's bash 3.2; on a
                  tag v<VERSION>, that setup published as a GitHub release
```

How the layers depend on each other (arrows point at what is imported):

```
cmd/awansid
   |
   v
internal/daemon
   |
   v
internal/server  (the only package that imports gin)
   |
   v
trading, account, feed, credentials      (business logic, no HTTP)
   |
   v
exchange/*, store, trade, domain, pool, ttlcache, refusal
```

Lower layers never import higher ones. `domain` imports almost nothing and is
imported by almost everything.

---

## 3. The reading path, stage by stage

Each stage lists files in order and what to look for in each. Do not try to
understand every line. Read the comments: in this codebase they explain
**why**, and they are the real documentation.

### Stage 0: orientation (30 min)

1. `README.md`: what the product does, the run modes.
2. `CLAUDE.md`: project conventions.
3. `go.mod`: the direct dependencies are few. Learn what each is for:
   - `gin-gonic/gin`: HTTP router and middleware
   - `jackc/pgx/v5`: Postgres driver
   - `coder/websocket`: websockets
   - `ethereum/go-ethereum`: signing (Hyperliquid uses Ethereum style keys)
   - `vmihailenco/msgpack/v5`: packing a Hyperliquid action before it is
     hashed and signed
   - `google/uuid`: ids
   - `wailsapp/wails/v3`: the desktop app's window, only in
     `cmd/awansi-desktop`
   - `ulikunitz/xz`: unpacking the Postgres binaries the desktop app
     carries, in `internal/localdb`
   - `golang.org/x/sys`: Windows' registry, known folders and message
     boxes, in `internal/desktop` and the two Windows programs

### Stage 1: the server's entry point

4. `cmd/awansid/main.go` (87 lines) and its `appdb.go`, then `internal/daemon/daemon.go`
   (214 lines). Read all of both. In `main.go` look for:
   - `flag.String`, `flag.Bool`, `flag.Duration`, `flag.Parse()`: stdlib flags.
   - `slog.New(slog.NewTextHandler(...))`: structured logging, stdlib since Go 1.21.
   - `signal.NotifyContext(context.Background(), os.Interrupt)`: one root
     `ctx` that is cancelled on Ctrl+C. Every goroutine below watches it.
   - `version.String()`, from `internal/version/version.go`: its
     `//go:embed VERSION` and `var release = ""`, set by
     `-ldflags "-X github.com/efebzkurt/awansi/internal/version.release=..."`
     (see `build_daemon` in `deploy/env.sh`), are two ways to bake data into
     a binary.
   - `daemon.Run(ctx, daemon.Config{...})`: everything else is behind this
     one call, which returns an error rather than exiting.

   In `daemon.go` look for:
   - `net.Listen` before anything else is built: a taken port is refused
     before a feed is dialled or the database opened.
   - `go func(...) { b.Run(ctx) }(venue, b)`: background goroutines per venue.
   - `server.New(...)` then `SetMarkBoards`, `SetVersion`, `SetAuth`: build
     the object, then inject optional parts.
   - `&http.Server{ReadHeaderTimeout: ...}` and `httpSrv.Shutdown(...)`:
     graceful shutdown. Gin is only the `Handler`; the server is stdlib.
   - `validateBind`: refusing to start on anything but loopback, in either
     mode. Note the closed `switch` on `--auth`.
5. `internal/daemon/auth.go`: what `setupAuth` builds for the account:
   database (`store.Open`), master key (`secrets`), the account hub
   (`account.NewHub`), and the exact origins a write may come from
   (`localOrigins`). Environment variables are constants at the top.

### Stage 2: Gin, the HTTP layer

6. `internal/server/routes.go`. **The most important Gin file.**
   - `gin.New()` rather than `gin.Default()`: no built-in logger or recovery,
     the project writes its own.
   - `gin.SetMode(gin.ReleaseMode)`, `r.SetTrustedProxies(nil)`.
   - Router flags `HandleMethodNotAllowed`, `RedirectTrailingSlash`,
     `RedirectFixedPath`, each with its reason.
   - Global middleware, outermost first:
     `r.Use(s.withRecover, s.withLocalHost, s.withSecurityHeaders, s.withPublicRate, s.withUser, s.withLog)`.
   - **Route groups as security gates**:
     ```go
     read  := r.Group("", s.requireUser)
     write := r.Group("", s.requireUser, s.requireSameOrigin)
     ```
     A new route inherits its group's gates, so it cannot forget one.
   - Path params: `:venue`, `:symbol`, `:id`.
   - `gin.WrapH(...)`: wrap a plain `http.Handler` (the built frontend,
     `server/static.go`) so `r.NoRoute` serves it for every unknown path:
     the page itself for `/` and `/profile`, the hashed files under
     `/assets/`. `Handler` takes the page as an `fs.FS`, so one handler
     serves `awansid --static` (`os.DirFS`) and the desktop app's copy
     inside the binary (`frontend.Page`, a `go:embed` behind the `desktop`
     build tag).
   - Propr is on with the account (`EnablePropr`, called from `daemon.Run`): it is
     offered in `/api/exchanges`, and `/api/propr/challenge`,
     `/api/propr/accounts`, `/api/propr/account` and
     `/api/portfolio?venue=propr` answer. A daemon with it off answers those
     with `s.notFound`, exactly like a path that is not there, and without a
     connected key no route can reach a Propr account. One key holds every challenge its owner has: which one is traded
     is kept on the credential row (`account`, migration 0024), chosen in the
     Exchanges dialog, and handed to the trader by the hub when it opens the
     account. See `server/propr.go`.
7. `internal/server/middleware.go`: what a Gin middleware is. A function
   taking `*gin.Context`. `c.Abort()` stops the chain; returning without it
   continues. The loopback `Host` check (`withLocalHost`, the defence
   against DNS rebinding), security headers, same-origin check, logging,
   recovery.
8. `internal/server/auth.go`:
   - `withUser` attaches the local account (`Auth.local`, the oldest users
     row, made on first boot) to every request, and **never blocks**.
   - `requireUser` is the gate: on `--auth=none` there is no account to
     attach, and it answers 401.
   - The user goes on the **request context**
     (`context.WithValue` on `c.Request`), not into `c.Set(...)`. That keeps
     everything below the HTTP layer free of Gin: they call `UserFrom(ctx)`.
   - `type ctxKey int` is a private key type, so no other package can collide.
9. `internal/server/httpio.go`: helpers every handler uses:
   `writeJSON`, `writeErr`, `decodeJSON` (with a body size cap),
   `timeoutCtx` (deadline derived from the request).
10. `internal/server/server.go`: the `Server` struct holds every dependency.
    Look at the generic caches: `ttlcache.New[domain.Venue, []domain.Instrument](...)`.
11. `internal/server/market.go`: simple public handlers (`handleHealth`,
    candles, symbols). Good "hello world" handlers to compare against the
    complex ones.

### Stage 3: one full request end to end

12. Follow `POST /api/orders`. Section 4 of this file walks through it in
    detail. Files: `server/orders.go`, `trading/place.go`,
    `trading/deps.go`, `trade/validate.go`, `store/orders.go`,
    `refusal/refusal.go`, `server/accounts.go`.

### Stage 4: concurrency

The hardest and most valuable part.

13. `internal/pool/`: a generic refcounted pool. Read the header comment
    first: open once per key, keep alive for a grace period, `sync.Once` so
    releasing twice is harmless, build without holding the mutex.
14. `internal/ttlcache/cache.go` with `cache_test.go`. The test names read
    like a specification: `TestTwoCallersForOneKeyFetchOnce`,
    `TestAFailedFetchIsAnsweredWithWhatIsHeld`.
15. `internal/feed/registry.go`, then `feed.go`, `board.go`: one feed per
    (venue, symbol), opened when a tab asks, closed when nobody watches.
16. `internal/server/session.go`, `session_subs.go`, `session_watch.go`: one
    websocket per browser tab (`handleWS`, then `session.run`). How feed
    updates fan out to tabs.
17. `internal/account/hub.go`: the same pool shape for private per-user
    connections. Then `internal/armed/armed.go`: how an entry is watched
    against the trade feed without a socket per account.

### Stage 5: the exchange boundary

18. `internal/exchange/market.go`: the `Market` interface, plus small
    optional interfaces (`CandleStreamer`, `ReseedPacer`, `MarkBoard`) that
    a venue may also implement. Code checks them with a type assertion:
    `if cs, ok := m.(CandleStreamer); ok { ... }`.
19. `internal/exchange/hyperliquid/`: a concrete implementation.
20. `internal/exchange/ratelimited.go`, `priority.go`: wrapping an interface
    to add behaviour (the decorator pattern).

### Stage 6: persistence and security

21. `internal/store/store.go`: `database/sql` with the pgx driver,
    connection pool limits, ping at startup.
22. `internal/store/migrate.go` and `internal/store/migrations/*.sql`: a
    small hand-written migrator, and the schema's history in 25 steps.
    Section 5 maps every table.
23. `internal/store/orders.go`, `users.go`: raw SQL, no ORM.
24. `internal/secrets/`, `internal/credentials/`: encrypting exchange keys
    at rest.

### Stage 7: tests

25. `internal/server/harness_test.go`: how handlers are tested with a real
    router and fake dependencies via `httptest`.
26. `internal/server/routes_test.go`: every route listed by hand and hit
    with a real request, to prove each gate.
27. `internal/server/orderpath_test.go`: the order path's full contract.
28. `internal/store/*_db_test.go`: tests that need a real database.

```sh
go test ./...
go test ./internal/server -run TestPlace -v
go vet ./...
```

---

## 4. Deep dive: the order path, `POST /api/orders`

The one route that spends money. Five layers, each a different Go lesson.

```
browser   frontend/src/shared/api/orders.js:63    post('/api/orders', {..., coid})
   |
   v
Gin middleware      server/routes.go:52, :76
   |   withRecover -> withLocalHost -> withSecurityHeaders -> withPublicRate -> withUser -> withLog
   |   then the group gates: requireUser -> requireSameOrigin
   v
HTTP handler        server/orders.go:41     handlePlaceOrder
   |   rate limit, decode, parse, timeout
   v
use case            trading/place.go:77     Service.Place
   |   open account -> instrument -> mark -> snapshot -> Validate -> ClaimOrder -> venue
   v
pure rules          trade/validate.go:109   Validate
   v
venue adapter       exchange/hyperliquid/trader/place.go:18   Trader.Place
   v
ledger              store/orders.go:58      ClaimOrder (INSERT ... ON CONFLICT DO NOTHING)
   v
afterwards          account/settle.go       the reconciler settles anything "unknown"
```

### Hop 1: the gates, before any handler code runs

`server/routes.go:76` and `:116`:

```go
write := r.Group("", s.requireUser, s.requireSameOrigin)
write.POST("/api/orders", s.handlePlaceOrder)
```

Before `handlePlaceOrder` runs:

1. `withLocalHost` (`server/middleware.go:24`) answers 403 to a `Host`
   that is not loopback. A web page that points its own domain at
   `127.0.0.1` (DNS rebinding) still sends its own name as the `Host`, so
   this is what keeps it out.
2. `withUser` (`server/auth.go:114`) reads the local account
   (`Auth.local`, cached after the first read) and puts it on the request
   context:
   ```go
   c.Request = c.Request.WithContext(context.WithValue(c.Request.Context(), userKey, u))
   ```
   There is no sign-in: the daemon answers only on loopback, so whoever can
   reach it is the owner.
3. `requireUser` (`auth.go:132`) is the gate: no account, `401`, `c.Abort()`.
4. `requireSameOrigin` (`middleware.go:57`): checks `Origin` against the
   exact list `localOrigins` built (this daemon's own address and the Vite
   dev server's) and refuses `Sec-Fetch-Site: cross-site`. With no sign-in,
   this is what stops another site's page from posting an order.

### Hop 2: the HTTP handler stays thin

`server/orders.go:41` does six things and then hands off:

```go
u, ok := requireUserFrom(w, r)                               // 1. who
if s.overOrderRate(w, u.ID.String(), "...") { return }       // 2. per-user rate limit
if !decodeJSON(w, r, &req, 8<<10, "...") { return }          // 3. body, capped at 8 KB
venue, err := domain.ParseVenue(...)                         // 4. strings -> types
side, err := trade.ParseSide(req.Side)
ctx, cancel := timeoutCtx(r, 45*time.Second)                 // 5. deadline
defer cancel()
out, err := s.trading.Place(ctx, trading.PlaceTicket{...})   // 6. hand off
if err != nil { s.answer(w, err); return }
```

- The rate limit (`server/limits.go:39`) is checked before any work, and sets
  `Retry-After`.
- `decodeJSON` wraps the body in `http.MaxBytesReader`. Plain
  `encoding/json`, not Gin's `ShouldBindJSON`: the project prefers stdlib.
- The deadline comes from `r.Context()`, so a closed tab cancels the venue call.
- Strings become typed values (`domain.Venue`, `domain.Side`) at the edge.

### Hop 3: the use case, `trading.Service.Place`

`trading/place.go:77`. Each step returns a refusal or moves on.

**A. Open the user's venue connection.**

```go
acct, release, err := s.Open(t.UserID, t.Venue)
if err != nil { return Placed{}, err }
defer release()
```

`s.Acquire` is `HubAcquire(hub)` in the daemon (`deps.go:166`): a refcounted
pool, one private connection per (user, venue) shared by every tab.
`release` is a no-op on error, so `defer release()` is always safe.

**B. Instrument.** `instrumentFor` (`trading/orders.go:77`) gets tick size,
step size, minimums, max leverage. Venue failure is `Upstream`; unlisted
symbol is `Invalid`.

**C. Leverage ceiling fallback** (`place.go:107`). Asks for the signed
leverage ladder only when the answer could change the outcome.

**D. Mark price, from the server, never the browser.** `s.Mark` is a func
field (`MarkFunc`). In the daemon it is `server.markPrice` (`server/orders.go:127`),
reading the live feed board. `FreshMark` (`trading/orders.go:120`) refuses a
missing or stale price as a `Conflict`.

**E. Account, read for the decision.** `acct.Fresh` (`account/fresh.go`):
the balance and positions are read now, once per two seconds whoever asks,
and again after anything was sent. The daemon holds no socket that would
keep them current; the browser does, for the screen. An account that cannot
be read is refused: balance and positions would be guesses. Then sum `held`, the notional already open on the
same side, because the leverage ladder caps the whole position.

**F. Validate** (Hop 4), wrapped as `refusal.Invalid` on error.

**G. `AddsToPosition`**: tells the trader whether protection replaces an
existing stop.

**H. Record before sending.** The most important decision in the path:

```go
row, created, err := s.Ledger.ClaimOrder(ctx, store.OrderRow{... Status: domain.StatusSubmitting})
if err != nil { return refuse(refusal.Failed, "That order could not be saved. Please try again.") }
if !created   { return Placed{Row: row, Duplicate: true}, nil }
```

Database down: nothing is sent. A retry: nothing is sent.

**I. Wake the reconciler and send.**

```go
acct.Touch()
entry, follow, err := acct.Trader().Place(ctx, order)
```

**J. Classify the failure** (`place.go:218`):

```go
status := domain.StatusRejected
if errors.Is(err, context.DeadlineExceeded) || strings.Contains(err.Error(), "did not answer") {
    status = domain.StatusUnknown
}
```

A timeout is **not** a rejection. The order may be resting on the book. It is
marked `unknown` and never resent; the reconciler settles it (Hop 8).

**K. Record success.** `MarkOrderSent` saves the venue's id; `recordLegs`
saves TP/SL legs as child rows with ids derived from the entry's coid. If no
legs came back, the levels are saved on the entry as a plan.

Note which errors after the venue call are only **logged**, not returned.
The order is already at the exchange; reporting "failed" would make the user
click again.

### Hop 4: the rules are a pure function

`trade/validate.go:109`. No context, no IO. Inputs in, `domain.PlaceOrder`
or an error out, so `validate_test.go` tests it with plain values.

| Check | Why |
|---|---|
| coid matches `^[0-9a-f]{32}$` | Hyperliquid's client id is 128 bits |
| limit price snapped to tick; refused if more than 50% from mark | catches a misplaced decimal point |
| stop trigger on the correct side of the market | a buy stop below market would fire instantly |
| stop sized at the trigger, not the mark | that is the price it enters at |
| `resolveSize`: qty, notional or risk % to base units | three ways to say a size |
| `smallestQty`: min value, min size, one lot, folded into one number | one minimum, the one that works |
| `floorToStep`: floor, never round | rounding up could exceed free margin |
| `clampLeverage`, `checkNotional` (skipped for reduce-only) | reduce-only frees margin |
| `checkBracket` | TP and SL on the correct sides |

Error messages are written for the person reading the ticket, and they travel
unchanged to the UI.

### Hop 5: idempotency in SQL

`store/orders.go:58`:

```sql
INSERT INTO orders (...) VALUES (...)
ON CONFLICT (user_id, venue, client_order_id) DO NOTHING
RETURNING id
```

New coid: a row returns, `created=true`. Seen coid: no row, `Scan` gives
`sql.ErrNoRows`, caught with `errors.Is`, then the existing row is fetched.
The browser mints the coid (`newClientOrderID` in
`frontend/src/shared/lib/clientOrderId.js`), so
double clicks and reconnect resends reuse it.

Read the comment at `store/orders.go:79` about `NULLIF($11::numeric,0)`: a
real bug where Postgres typed a parameter as integer and stored `0.08367` as
`0`.

### Hop 6: the venue adapter

`exchange/hyperliquid/trader/place.go:18`. Resolves the symbol, sets leverage
(a failure is a warning, not fatal), builds an `orderRequest` (side, size,
price or trigger, reduce-only, the client id), and `placeOne` turns it into
the venue's wire order: the price rounded to five significant figures, a
market order priced five percent through the touch. No builder and no fee of
this terminal's own is ever named. Deliberately does not touch margin type.

The signing itself is in `exchange/hyperliquid/sign.go`: the action packed as
msgpack, with the nonce and a vault flag appended, hashed with keccak, and
signed as EIP-712 typed data by the agent key. A field out of order there is
not an error message; the venue recovers some other address and answers that
the API wallet does not exist. `sign_test.go` re-signs actions the venue
accepted and checks every signature matches.

### Hop 7: errors become statuses in one place

`refusal/refusal.go`:

```go
type Kind int
const ( Invalid Kind = iota + 1; NotFound; Conflict; Failed; Upstream )
type Error struct { Kind Kind; Msg string; Extra map[string]any }
```

`server/accounts.go:53`, `answer()`:

```go
var ref refusal.Error
if !errors.As(err, &ref) {   // unclassified: a bug, so 500 and a log line
    s.log.Error("an unclassified error reached the order path", "err", err)
    writeErr(w, 500, "Something went wrong on our side. Please try again in a moment."); return
}
// Extra keys merged beside "error", status from statusOf(ref.Kind)
```

`statusOf`: Invalid 400, NotFound 404, Conflict 409, Failed 500, Upstream 502.

- `errors.As` extracts a typed error from a wrapped chain.
- `iota + 1` means the zero value is not a valid Kind.
- `trading` never imports `net/http`; it could be driven from a CLI or gRPC.

### Hop 8: afterwards, the reconciler

`reconcileOrders` in `account/settle.go:34`. Periodically, and sooner after `acct.Touch()`, reads
rows still `submitting` or `unknown`, **asks** the venue what happened, writes
the answer, and publishes an event so the tab updates. It never resends.

The daemon holds no Hyperliquid account socket. Hyperliquid allows one IP ten streamed
accounts and 1200 weight a minute, shared by everything on that network, so
the browser reads its own account from Hyperliquid (the
`account_source` frame, `domain.AccountSource`) and the daemon reads only
when it must:

- a pass every five minutes while a tab watches (`reconcileLoop` in
  `account/reconcile.go`), for the ledger and the history;
- `Hub.Sweep` (`account/sweep.go`) every five minutes for accounts with an
  outcome the ledger does not know (`store.LiveOrderAccounts`);
- one order at a time (`Account.Observe`, two weight) when a tab reports
  that one of its orders ended or filled
  (`POST /api/account/:venue/observed`, `trading/observed.go`), and when
  `internal/armed` sees the trades reach a resting entry's level
  (`store.ArmedEntries`).

An entry carrying a target and stop gets them when it first fills. Every way
that fill is noticed (a tab's report, the entry watcher, the trade in the
history, the pass's `protectWaiting`, the order path when a limit crosses)
ends in `Account.ProtectEntry` (`account/protect.go`). It decides from the
ledger row, not the venue's frame, and `store.ClaimProtection` lets exactly
one caller place the bracket (`orders.protected_at`, migration 0023).

### Every way it can stop

| Where | Status | Test in `server/orderpath_test.go` |
|---|---|---|
| no account (`--auth=none`) | 401 | `TestPlaceOrderRefusesARequestWithNoAccount` |
| too many orders | 429 | `TestPlaceOrderIsRateLimitedPerAccount` |
| bad body, venue, side | 400 | `...BodyItCannotRead`, `...UnknownVenue`, `...UnknownSide` |
| no key for the venue | 400 | `...AccountItCannotOpen` |
| venue will not list markets | 502 | `...WillNotListItsMarkets` |
| symbol not listed | 400 | `...SymbolTheVenueDoesNotList` |
| no live price | 409 | `...MarketWithNoLivePrice` |
| account cannot be read | 409 | `...AccountThatCannotBeRead` |
| below minimum, over ceiling | 400 | `...UnderTheVenueMinimum`, `...OverTheVenueCeiling` |
| ledger refuses the row | 500, venue not called | `TestAnOrderTheLedgerWillNotTakeIsNotSent` |
| duplicate coid | 200 + `duplicate` | `TestTheSameOrderTwiceIsSentOnce` |
| venue rejects | 502, row `rejected` | `TestARejectedOrderIsRecordedAsRejected` |
| venue times out | 502, row `unknown` | `TestATimedOutOrderIsRecordedAsUnknownRatherThanRejected` |
| unclassified error | 500 | `TestAnUnclassifiedErrorIs500RatherThanAGuess` |

### Why it is testable: the seams in `trading/deps.go`

- **Narrow interfaces, defined where they are used.** `Ledger` lists the 8
  methods the order path calls, not the 20 on `*store.Store`.
- **Compile-time check:** `var _ Ledger = (*store.Store)(nil)`. If a
  signature drifts, this line stops compiling.
- **Func-typed dependencies:** `AcquireFunc`, `MarkFunc`. A test assigns a
  closure; no mock library.
- **No covariant returns in Go** (`deps.go:107`). The real account's
  `Trader()` returns the whole `exchange.Trader`, so it does not satisfy an
  interface whose `Trader()` returns this package's narrower `Trader`, even
  though one contains the other. Fix: embed and restate one method.
  ```go
  type liveAccount struct{ *account.Account }
  func (a liveAccount) Trader() Trader { return a.Account.Trader() }
  ```
- **Safe default:** `NoAccounts` returns an error rather than a nil function
  being called.

---

## 5. The database

One Postgres database: the one the desktop app runs itself
(`internal/localdb`), on port 5434 with its data in `%LOCALAPPDATA%\Awansi\db`.
Development uses the same one: `deploy/dev.sh` starts the daemon with
`-app-db` (`cmd/awansid/appdb.go`), which reads the app's settings and starts
that Postgres if the app has not. Only `--auth=local` uses it: `--auth=none`
runs with no database at all.

Every query is hand-written SQL in `internal/store/`, one file per area, and
the schema is built by the numbered files in `internal/store/migrations/`,
applied in order at startup by `store.Migrate` and recorded in
`schema_migrations`. To change the schema, add the next numbered file; never
edit one that has shipped, because every installed terminal has already run it.

### 5.1 Four rules every table follows

- **Everything belongs to a user.** Every table but `users` has a `user_id`
  that references `users(id)` with `ON DELETE CASCADE`, and every index starts
  with it. A local terminal has one users row, made on first boot, but the
  rule stays: it is what makes a query that forgets the account fail to
  compile into a wrong answer, and it costs nothing.
- **Money is `NUMERIC`, written and read as text.** A price goes in as the
  exchange's own string and comes out digit for digit (`price::text`), so
  `0.08370` stays `0.08370`. Never a float.
- **Two kinds of time.** What the exchange stamped is `at_ms` / `created_ms`,
  a `BIGINT` of milliseconds, exactly as the venue sent it. What this side
  stamped is `TIMESTAMPTZ` (`created_at`, `submitted_at`).
- **Writes are safe to repeat.** Inserts carry a unique key and
  `ON CONFLICT`, so a retry, a reconnect or two requests at once can never
  make a second copy (Hop 5 above is the order path's case).

### 5.2 The tables

```text
                          users
                            |
     +-----------+----------+-----------+-------------+
     |           |          |           |             |
 exchange_   orders <--- fills    history_*      position_
 credentials (ours)     (ours)    (the venue's)  charts
```

| Table | What one row is | Key | Written by |
|---|---|---|---|
| `users` | the terminal's account: chosen exchange, saved workspace (`JSONB`); one row, the oldest, which `LocalUser` returns | `id` | `store/users.go` |
| `exchange_credentials` | one exchange key, sealed: only ciphertext (`salt`, `wrapped_dek`, `secret_ct`) and the last four characters, and which account under the key is traded (`account`, Propr's challenges) | unique `(user_id, venue)` | `store/credentials.go`, sealed by `internal/secrets` |
| `orders` | **this side's record** of every order it sent, claimed before the exchange is asked | unique `(user_id, venue, client_order_id)` | `store/orders.go` (Hop 5), updated by the reconciler |
| `fills` | an execution of one of those orders, from the venue's trade history | unique `(user_id, venue, venue_trade_id)` | `store/fills.go` |
| `history_trades` | **the exchange's record** of an execution, copied in by the history passes, with the position size before it | `(user_id, venue, symbol, trade_id)` | `store/history.go` |
| `history_orders` | the exchange's record of an order, filled or not | `(user_id, venue, kind, symbol, order_id)` | `store/history.go` |
| `history_funding` | one funding payment, per market per hour | `(user_id, venue, symbol, at_ms)` | `store/history_positions.go` |
| `history_symbols` | a market the account has ever traded, so the passes know what to read | `(user_id, venue, symbol)` | `store/history.go` |
| `history_coverage` | which span of time each kind of history is complete for | `(user_id, venue, kind, symbol)` | `store/history.go` |
| `position_charts` | the chart under a closed position, kept once it is whole (`JSONB`) | `(user_id, venue, position_id)` | `store/position_charts.go` |

Why `orders`/`fills` and `history_*` both exist: the first pair is what this
program did, written at the moment it did it, and it is what makes an order
idempotent and lets the reconciler compare the two sides. The second is the
exchange's own account of everything, including what was traded from its own
app, copied in so the history tabs never wait on the exchange. They overlap on
purpose and are never merged.

`history_coverage` is what lets the history tabs say "none in this range"
honestly: a range is only empty if a pass has read all of it. See
`internal/account/history.go`.

### 5.3 How it grows

Nothing is deleted except with its user. For the account, roughly:

- `history_trades`, `history_orders`: as many rows as the account trades.
  Hyperliquid keeps the last 10,000 fills, so a heavy trader's first read is
  about that, then a few hundred a day.
- `history_funding`: one row per open market per hour, so about 9,000 a
  year for one position held all year.
- `position_charts`: about 2 KB per position somebody has opened in the
  history, only once.
- `orders`, `fills`: only what was traded through this terminal.

Even a heavy trader's account is tens of thousands of rows, which Postgres
answers from these indexes in a few milliseconds. The reads that run most are
measured in `migrations/0022_history_indexes.sql`, at 3 to 5 ms on a heavy
account among a hundred, which is far more than one terminal holds.

`store.Open` allows 25 open connections from the daemon
(`SetMaxOpenConns`), well under Postgres's default of 100.

### 5.4 Looking at it yourself

With the app or `deploy/up.sh` running, its password is
`AWANSI_DESKTOP_DB_PASSWORD` in `%APPDATA%\Awansi\.env.local`:

```sh
"$LOCALAPPDATA/Awansi/postgres-16.9.0/bin/psql" -h 127.0.0.1 -p 5434 -U awansi -d awansi
\dt                      # the tables
\d history_trades        # one table's columns and indexes
go run ./cmd/awansictl counts
```

---

## 6. Go and Gin concepts index

| Concept | Where to see it |
|---|---|
| `cmd/` per binary, thin `main` | `cmd/awansid/main.go`, `cmd/awansictl/main.go` |
| Subcommands with `flag.NewFlagSet` | `cmd/awansictl/cred.go` |
| `go:embed`, `-ldflags -X` | `internal/version/version.go:17`, `build_daemon` in `deploy/env.sh` |
| Build tags, `go:embed` of a directory | `frontend/page.go`, `frontend/page_none.go` |
| Root context and graceful shutdown | `cmd/awansid/main.go:52`, `internal/daemon/daemon.go:167` |
| Structured logging with `slog` | everywhere |
| Gin groups as auth gates | `internal/server/routes.go:75` |
| Gin middleware and `c.Abort()` | `internal/server/middleware.go`, `auth.go:132` |
| Wrapping stdlib handlers in Gin | `routes.go:147`, `gin.WrapH` |
| Context values with a typed key | `internal/server/auth.go:87` |
| Request-scoped timeouts | `internal/server/httpio.go` `timeoutCtx` |
| Capped JSON decoding | `internal/server/httpio.go` `decodeJSON` |
| Generics | `internal/pool/`, `internal/ttlcache/` |
| `sync.Mutex`, `sync.Once`, refcounting | `internal/pool/` |
| Interface-based dependency injection | `internal/trading/deps.go`, `service.go` |
| Optional interfaces by type assertion | `internal/exchange/market.go` |
| Typed errors, `errors.Is`, `errors.As` | `internal/refusal/`, `server/accounts.go:53` |
| `database/sql` + pgx, raw SQL | `internal/store/` |
| Idempotent insert | `internal/store/orders.go:58` |
| Handler tests with `httptest` | `internal/server/harness_test.go`, `orderpath_test.go` |
| Pure functions tested with plain values | `internal/trade/validate_test.go` |

---

## 7. Exercises

1. **Run both binaries.**
   ```sh
   go run ./cmd/awansictl help
   go run ./cmd/awansictl probe feeds
   go run ./cmd/awansid --auth=none
   ```
   The probe hits Hyperliquid's public data only, no account needed, and so
   does a daemon on `--auth=none`, which needs no database either.
2. **Watch the websocket.** Run the daemon and `npm --prefix frontend run dev`,
   open DevTools, Network, WS, and watch frames while reading `session.go`.
3. **Add a read route.** `GET /api/ping-user` returning the user id, in the
   `read` group. Add it to `routes_test.go`. Touches routing, middleware,
   context and tests.
4. **Break idempotency on purpose.** Move `ClaimOrder` after
   `acct.Trader().Place` in `trading/place.go`, run
   `go test ./internal/server -run TestTheSameOrderTwiceIsSentOnce -v`, read
   the failure, revert.
5. **Add a rule.** Refuse orders with notional under 1 USD in
   `trade.Validate`. Write the failing test in `validate_test.go` first.
6. **Debug live.** With `.env.local` loaded, set a Delve breakpoint at
   `trading/place.go:192` (`dlv debug ./cmd/awansid`), send one order twice
   with the same coid, watch `created` turn false.
7. **Compare siblings.** Read `trading/close.go`, `cancel.go`, `amend.go`.
   List how each differs from `Place`.
