-- What the position history is read from: every fill's position before it,
-- and the funding the account was paid or charged.
--
-- start_position is Hyperliquid's startPosition, the signed size of the
-- position before the fill. A fill that starts from zero opens a position and
-- one that ends at zero closes it, so with it on file a position's start and
-- end are read from the archive and never worked out. NULL on fills archived
-- before this column, until the next pass reads their span again; see
-- CoverStarts in internal/store/history.go.
ALTER TABLE history_trades ADD COLUMN IF NOT EXISTS start_position NUMERIC;

-- One payment per market per funding time. Positive was paid to the account,
-- negative was charged to it, as the venue writes it.
CREATE TABLE IF NOT EXISTS history_funding (
    user_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue    TEXT NOT NULL,
    symbol   TEXT NOT NULL,
    at_ms    BIGINT NOT NULL,
    amount   NUMERIC NOT NULL,
    PRIMARY KEY (user_id, venue, symbol, at_ms)
);

-- Two more kinds of span: the funding read, account wide, and the markets
-- whose fills have been read with their start positions.
ALTER TABLE history_coverage DROP CONSTRAINT IF EXISTS history_coverage_kind_check;
ALTER TABLE history_coverage ADD CONSTRAINT history_coverage_kind_check
    CHECK (kind IN ('income', 'trades', 'orders', 'orders_unfilled', 'funding', 'starts'));
