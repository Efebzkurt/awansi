-- Indexes for the history reads, measured on a heavy account (three years of
-- hourly funding on five markets, fifty thousand orders and trades) among a
-- hundred others.
--
-- The funding read asks for a time range across every market. The primary key
-- puts symbol before at_ms, so it could only narrow to the account and then
-- read all of its payments: 109 ms for one page, 3 ms with this.
CREATE INDEX IF NOT EXISTS history_funding_time_idx
    ON history_funding (user_id, venue, at_ms);

-- The trade history asks, for each trade on the page, whether its order could
-- only reduce. The primary key has kind between venue and symbol, and the
-- trade does not know its order's kind, so nothing served the lookup and
-- Postgres hashed the whole table instead: 112 ms a page, 4 ms with this and
-- the query asking only about the page's own rows (store/history.go).
CREATE INDEX IF NOT EXISTS history_orders_order_idx
    ON history_orders (user_id, venue, symbol, order_id);

-- The unique (user_id, venue) index already serves every lookup by user, so
-- this one was only a second copy to keep up on every write.
DROP INDEX IF EXISTS exchange_credentials_user_idx;
