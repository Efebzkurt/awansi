-- What a trade did to the position, as the venue stated it.
--
-- Hyperliquid states it on every fill, "Open Long", "Close Short", and
-- "Long > Short" for a fill that flips a position, and that cannot be worked
-- out afterwards from the rest of the row. Binance does not state it, so its
-- rows leave this empty and the reader works it out. See
-- domain.TradeDirection.
ALTER TABLE history_trades ADD COLUMN IF NOT EXISTS dir TEXT NOT NULL DEFAULT '';
