-- The account's history as the exchange keeps it, for the two history tabs.
--
-- Apart from orders and fills on purpose. Those are the terminal's working
-- ledger: what it placed and what it has heard, written as it goes. These are
-- copies of the exchange's own records, read back from its history endpoints,
-- and the tabs show nothing else.
--
-- Money is NUMERIC with no scale, which in Postgres keeps the digits it was
-- given, trailing zeros included: '1.30600' comes back as 1.30600. Read out as
-- text, every figure is the exchange's own string.
--
-- Kept for good, rather than for the three months the exchange keeps them.
-- Past records do not change, so each is read once, and the archive is what
-- lets a history reach back further than the exchange's.

CREATE TABLE IF NOT EXISTS history_trades (
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue            TEXT NOT NULL,
    symbol           TEXT NOT NULL,
    -- The exchange's ids are per market, so the market is part of the key.
    trade_id         TEXT NOT NULL,
    order_id         TEXT NOT NULL DEFAULT '',
    side             TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    position_side    TEXT NOT NULL DEFAULT '',
    price            NUMERIC NOT NULL,
    qty              NUMERIC NOT NULL,
    quote_qty        NUMERIC,
    commission       NUMERIC,
    commission_asset TEXT NOT NULL DEFAULT '',
    realized_pnl     NUMERIC,
    maker            BOOLEAN NOT NULL,
    at_ms            BIGINT NOT NULL,
    PRIMARY KEY (user_id, venue, symbol, trade_id)
);

CREATE INDEX IF NOT EXISTS history_trades_time_idx
    ON history_trades (user_id, venue, at_ms DESC);

CREATE TABLE IF NOT EXISTS history_orders (
    user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue           TEXT NOT NULL,
    -- 'order' or 'algo'. Binance keeps conditional orders on a separate
    -- service with ids of their own, which could collide with an order's.
    kind            TEXT NOT NULL CHECK (kind IN ('order', 'algo')),
    symbol          TEXT NOT NULL,
    order_id        TEXT NOT NULL,
    client_id       TEXT NOT NULL DEFAULT '',
    side            TEXT NOT NULL CHECK (side IN ('buy', 'sell')),
    position_side   TEXT NOT NULL DEFAULT '',
    type            TEXT NOT NULL,
    orig_type       TEXT NOT NULL DEFAULT '',
    price           NUMERIC,
    avg_price       NUMERIC,
    trigger_price   NUMERIC,
    working_type    TEXT NOT NULL DEFAULT '',
    orig_qty        NUMERIC,
    executed_qty    NUMERIC,
    cum_quote       NUMERIC,
    -- The exchange's own word. GONE is ours: an ordinary order that was open
    -- when last read and has since been deleted by the exchange, which it does
    -- only to one cancelled or expired without a fill, so that much is known
    -- and which of the two is not.
    status          TEXT NOT NULL,
    final           BOOLEAN NOT NULL,
    time_in_force   TEXT NOT NULL DEFAULT '',
    reduce_only     BOOLEAN NOT NULL DEFAULT false,
    close_position  BOOLEAN NOT NULL DEFAULT false,
    created_ms      BIGINT NOT NULL,
    updated_ms      BIGINT NOT NULL DEFAULT 0,
    actual_order_id TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (user_id, venue, kind, symbol, order_id)
);

CREATE INDEX IF NOT EXISTS history_orders_time_idx
    ON history_orders (user_id, venue, created_ms DESC);

CREATE INDEX IF NOT EXISTS history_orders_open_idx
    ON history_orders (user_id, venue) WHERE NOT final;

-- Which markets this account has touched, so history can be asked for.
--
-- Every history endpoint needs a symbol. These come from the income history,
-- the private stream, the open positions and orders, and this terminal's own
-- ledger, and a market once seen stays on the list.
CREATE TABLE IF NOT EXISTS history_symbols (
    user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue     TEXT NOT NULL,
    symbol    TEXT NOT NULL,
    found_ms  BIGINT NOT NULL,
    PRIMARY KEY (user_id, venue, symbol)
);

-- The span each kind of record has been read in full, per market.
--
-- This is what lets a tab say "complete" and mean it. A range is only shown as
-- complete where every market the account has touched was read across all of
-- it, and where it was not, the tab says from when and why.
--
-- kind is 'income' (symbol empty: it is how the markets are found), 'trades',
-- 'orders', or 'orders_unfilled': ordinary orders cancelled or expired without a
-- fill, which the exchange deletes three days after they were made, so they are
-- complete only for spans read within three days.
CREATE TABLE IF NOT EXISTS history_coverage (
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue    TEXT NOT NULL,
    kind     TEXT NOT NULL CHECK (kind IN ('income', 'trades', 'orders', 'orders_unfilled')),
    symbol   TEXT NOT NULL DEFAULT '',
    from_ms  BIGINT NOT NULL,
    to_ms    BIGINT NOT NULL CHECK (to_ms >= from_ms),
    PRIMARY KEY (user_id, venue, kind, symbol)
);
