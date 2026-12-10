-- The levels an entry carries before it has filled.
--
-- Until now the target and the stop were only ever readable as orders: Binance
-- places them as two further orders the moment the entry goes in, so they are
-- rows here and the chart finds them. Bybit and OKX attach them to the entry
-- itself, and an attached bracket is not an order -- it is a property of one.
-- So on those two venues a resting entry's protection existed at the exchange
-- and nowhere this terminal could see it, and the chart drew nothing.
--
-- These two columns are that missing half. They are what was asked for, on the
-- order it was asked for, which is the only record that survives a page reload
-- on a venue that keeps the bracket inline.
--
-- Deliberately on the entry row rather than a table of their own: a bracket
-- belongs to exactly one order, moves with it, and dies with it. A child table
-- would model a relationship that cannot vary.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS take_profit NUMERIC(38, 12);
ALTER TABLE orders ADD COLUMN IF NOT EXISTS stop_loss   NUMERIC(38, 12);

-- NULL and zero are the same thing here and both mean "no level of this kind".
-- A price of zero is not a level anybody can have asked for, so there is no
-- state being flattened -- unlike paid_until, where NULL and a past timestamp
-- are genuinely different facts.
-- ADD CONSTRAINT has no IF NOT EXISTS, and these files are sometimes applied to
-- a database by hand before the binary that knows about them ships.
DO $$
BEGIN
    ALTER TABLE orders ADD CONSTRAINT orders_levels_positive
        CHECK (COALESCE(take_profit, 1) > 0 AND COALESCE(stop_loss, 1) > 0);
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
