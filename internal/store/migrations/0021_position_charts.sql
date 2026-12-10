-- The chart of a closed position, kept once it is drawn.
--
-- A position taken back to flat never changes: its fills are done, and the
-- candles around them are history. So the first time somebody opens one, the
-- candles are read from the venue and kept here with the fills, and every look
-- after that is answered from this row without asking the venue anything.
--
-- position_id is the closing fill's id, which no other position on the venue
-- shares; see domain.PositionRecord. chart is the whole answer as JSON: the
-- interval, the window, the candles and the fills. Only a window whose last
-- candle has closed is written, so a row never holds a candle still forming.
CREATE TABLE IF NOT EXISTS position_charts (
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue       TEXT NOT NULL,
    position_id TEXT NOT NULL,
    symbol      TEXT NOT NULL,
    chart       JSONB NOT NULL,
    saved_ms    BIGINT NOT NULL,
    PRIMARY KEY (user_id, venue, position_id)
);
