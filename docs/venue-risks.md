# Where the venue disagrees with us

Things this terminal assumes about Hyperliquid that are either wrong, unverified,
or right today and not promised tomorrow. Each one is written as: what we do, what
the venue actually does, and what it costs when the two differ.

## Open

### 1. Nothing checks the venue's margin tiers before sending

**We do:** clamp to `Instrument.MaxLeverage`, the ceiling the venue publishes
per market.

**The venue does:** lowers the maximum leverage as the position grows, by its
margin tiers, and refuses an order the tier cannot carry.

**Cost if wrong:** an order refused at the venue after the reader has sized against
a leverage they cannot have at that size.

### 2. A bracket on a resting entry is a plan until the entry fills

**We do:** hold the levels on the entry row and place them when the fill arrives
(`Account.protectOnFill`).

**The venue does:** a position TP/SL closes a position, and there is none until
the entry fills.

**Cost:** between the fill and the legs landing, the position has no stop. Small,
loud (logged at error, pushed to the browser), and unavoidable without venue-side
brackets on the entry, but it is a real window and worth stating to a user.

### 3. A stop entry is withdrawn and placed again rather than amended

**We do:** take a resting stop entry off the book and place a new one at the new
trigger (`reseat` in `trading/amend.go`), and refuse an amendment of one in words.
An entry dragged across the market changes kind the same way, a limit
withdrawn and a stop placed or the reverse, since no modify does that.

**The venue does:** its modify would take a trigger order, and has not been
driven against a real account with one, so it is not trusted with one yet.

**Cost:** a new order id, a place at the back of the queue, and a moment with
nothing resting while the stop moves.

### 4. Untested against the live venue

Each of these is a first use that will happen on somebody's real money, and is
worth driving once on Hyperliquid with a small order at a level that will not
fill, cancelled by hand:

- stop entries
- partial closes
- order amendments
- the deferred bracket firing on a fill
- margin added to or taken off an isolated position, including a refusal for
  taking off more than the venue will release

### 5. Hyperliquid limits are per IP

**We do:** carry every public Hyperliquid stream on one shared websocket
(`hyperliquid.Mux`), give live account streams to at most eight accounts at
once and only while a tab is watching (`hyperliquid.MaxUserStreams`), and charge
every Hyperliquid REST read, the market data and the account reads alike,
to one process-wide budget of 1000 weight a minute (`hyperliquid.Budget`).

**The venue does:** allows an IP ten websockets, thirty new ones a minute, a
thousand subscriptions, ten distinct users across account subscriptions, and
1200 REST weight a minute. Past them it refuses everything from that IP at
once: every terminal and every other Hyperliquid client on the same network.

**Cost if wrong:** with one account per terminal the account limits are far
off; what is close is other software on the same IP, a bot or a second
terminal, sharing the same 1200 weight. A 429 slows the charts first.

**To settle it:** watch the daemon log for "no live stream for this hyperliquid
account" and for 429s from Hyperliquid.

### 6. Hyperliquid's protection is a position TP/SL placed after the fill

**We do:** place the target and the stop as `positionTpsl` trigger orders, size
zero, after a market entry fills, and hold them as a plan on a resting entry
until it fills (`hlWholePosition`, `protectParams`).

**The venue does:** reads size zero in a position TP/SL as the whole position,
and triggers on the mark. It also offers `normalTpsl`, attached to the entry,
which is not used: its legs are sized to the entry and stack when a position is
added to.

**Cost if wrong:** one round trip between the fill and the stop, see #2. If
size zero were ever read as zero, a stop would close nothing,
which the drive checks in the venue's own app.

### 7. A signed action that names a builder or sets a referrer

**We do:** sign every action ourselves, in `internal/exchange/hyperliquid/sign.go`.
Nothing sets a referrer, and an order names a builder only when the deployment
has one, and then only ours (`builder` in the trader's `hyperliquid_client.go`).
This used to need guarding: ccxt, which signed for this terminal until it was
replaced, set its own referrer and approved its own builder by default.

**The venue does:** sets a referrer once and forever, and attaches an approved
builder to every order that names one.

**Cost if wrong:** a stranger as somebody's permanent referrer, or every order
attributed to a builder they never chose. `TestHyperliquidOrdersCarryNoBuilder`
and `TestHyperliquidOrdersNameOurBuilder` hold the line against a fake that
accepts every approval, and the drive checks `maxBuilderFee` and `referral` on
the real account afterwards.

### 8. Hyperliquid history is limited by count, not by days

**We do:** read fills, orders and funding account-wide once a pass and answer
each market from that (`hyperliquid_history.go`), with a retention of 89 days.

**The venue does:** keeps the ten thousand most recent fills and two thousand
most recent orders, cancelled ones included.

**Cost if wrong:** an account placing more than two thousand orders between
two six-hourly passes loses the oldest of them from the archive. Nobody
trading by hand gets near it.

### 9. A Hyperliquid key expires, and is replaced by the next unnamed one

**We do:** keep the API wallet's name and expiry on the key, warn on an unnamed
one, and ask the venue every thirty minutes whether the signer is still an
agent of the account (`Trader.KeyProblem`), marking the key failed when not.

**The venue does:** expires an agent at its `valid_until` and replaces the
unnamed agent whenever another unnamed one is approved, including by its own
app. The account's balance stays readable either way, because it is public.

**Cost if wrong:** a key that shows as working while every order is refused.
Wallet-connected agents are named and set to 180 days less an hour.

### 10. Hyperliquid's ApproveAgent typed data is checked against its SDK, not a wallet

**We do:** build the approval as Hyperliquid's Python SDK does, field order
included, on the wallet's own chain, and recover the signer on the server
before relaying it (`hyperliquid.Agent`).

**Cost if wrong:** the venue recovers a different address from a correct
signature and refuses the approval. Nothing is lost, the person is told, and
the paste path still works; the first wallet connect on the drive settles it.

## Propr

Propr (`internal/exchange/propr`) is a prop firm whose challenge accounts fill
against Hyperliquid's markets on Propr's own books. It is open to the terminal's account. What was probed on 2026-11-30 against the
free demo is marked as such; the rest is from Propr's docs.

### P1. Every order leaves from one IP

**We do:** send every Propr order from the machine the terminal runs on.

**Propr does:** forbids "trading multiple accounts from the same household,
device, or IP address" and detects it by IP and device fingerprint.

**Cost if wrong:** two people trading Propr from one network, two terminals on
one home connection for instance, look like one person running several
accounts, which ends both without payout. One terminal, one person, one Propr
account.

### P2. Fills are Propr's, not Hyperliquid's

**We do:** draw Hyperliquid's book and trades, and take Propr's fills, marks and
profit as the account's truth.

**Propr does:** fills each order either on Hyperliquid or on its own book, at its
discretion. Probed: a market buy filled at Hyperliquid's best ask and the close
at its best bid, slippage zero, taker fee 0.045% and maker 0.015% (the docs say
0.075%).

**Cost if wrong:** a fill in a thin market further from the book on screen than
it looks. The fill toast shows Propr's price.

### P3. Moving an order is a cancel and a new one

**We do:** answer a drag of a resting order with a cancel, then a new order with a
fresh intent (`Trader.AmendOrder`). The row keeps its client id.

**Propr does:** has no modify.

**Cost:** a moment with nothing on the book, and the order loses its place in the
queue. If the new order is refused, nothing is resting and the error says so.

### P4. One-way here, two-sided there

**We do:** send an order against the open side reduce-only on that side, and
refuse one that would flip a position.

**Propr does:** keeps a long and a short on one coin apart; a sell without
reduce-only opens a short beside a long.

**Cost if wrong:** a hedge opened from Propr's own app shows here as the larger
side only (logged). Closing it here closes that side.

### P5. The daily loss is worked out, not read

**We do:** take the day's start as the balance less today's realised profit
after fees, from midnight UTC (`propr.Challenge`), and the floor as the
daily loss percentage of that start, which is how Propr's rulebook sets it.
It was a percentage of the account's starting size until 2026-12-05, which
on a day that began under the start showed more room than Propr allows.

**Propr does:** publishes no daily figure. Probed: this matched Propr's own
screen to the cent on the probe day.

**Cost if wrong:** the daily loss room inside Propr's row in the balance menu
is off by funding or by a different reset time. Propr's own rule is what fails the challenge.

### P6. Breakout entries are held by the daemon

**We do:** keep a stop that would open a position (a chart click through the
market) in the Propr trader, under a venue id of our own that carries its side,
level, size and client id (`held.go`). When Propr's mark reaches the level,
send a market order under the same client id; the ledger row becomes it and
its bracket goes on as on any fill. After a restart the reconciler asks about
the row, which re-arms it.

**Propr does:** refuses a stop with no open position behind it, with 13065
"position not found or not open" (probed 2026-12-01; the docs name 13056).
Its stops only close positions.

**Cost:** it fires only while the daemon reads the account: while a tab has it
open, and for ten minutes after it was last asked about. One with a target or
a stop is asked about every second its market is near the level
(`internal/armed`), so that holds with no tab open; one with neither fires
only while the account is being read. It fills at the market a moment after
the cross and never rests on Propr's book. A stop against an open position is
Propr's own, sent on the position.

### P7. The history is Propr's trades; the profit chart is built from them

**We do:** archive Propr's trades and orders for the history tabs
(`propr/history.go`), and build the position history from the trades the
way Hyperliquid's is built, from each trade's `positionSizeBefore`. The
profile's value and profit chart is put together from the same trades
(`propr/portfolio.go`): the start is the cash balance now less every closed
PnL and fee, and the last point is the equity now. The browser does not carry
a Propr position's profit to Hyperliquid's mark (`VENUE_MARKED`); the daemon
moves it with Propr's own marks.

**Propr does:** lists trades and orders newest first, 100 to a page, with no
time filter, and closed positions with entry, fees and closed PnL. Probed
2026-12-02: a position built from the trades matched Propr's closed position
to the last digit. It has no funding list.

**Cost if wrong:** funding is left out of the position history and the chart
(Propr charged none on the probe day). A hedge, a long and a short on one coin
at once (P4), breaks the one position per market the history assumes, and its
positions are left out. A balance Propr resets within one account would show as
a jump on the chart. Reads go back 5,000 rows.
