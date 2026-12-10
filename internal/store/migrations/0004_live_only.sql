-- One mode: live.
--
-- The DEMO half of this terminal simulated fills in the browser against the
-- live book. It taught the wrong lesson in the one way that matters -- a chart
-- that draws a position the exchange has never heard of -- so it is gone, and
-- with it every column that existed to tell the two apart.
--
-- What replaces it is a lock rather than a rehearsal. `armed` is off until the
-- user turns it on, and an order sent while it is off is refused by the server
-- rather than simulated. The difference from the mode it replaces is that both
-- of its states are true statements about the same account: locked, or trading.

ALTER TABLE users DROP COLUMN IF EXISTS mode;

-- Off on every account, including existing ones. A flag that decides whether a
-- click spends money is not one to inherit from a migration.
ALTER TABLE users ADD COLUMN IF NOT EXISTS armed BOOLEAN NOT NULL DEFAULT FALSE;

-- Demo orders never reached a venue: the API refused them before any credential
-- was opened, so these rows are records of something that did not happen.
DELETE FROM orders WHERE mode = 'demo';

ALTER TABLE orders DROP COLUMN IF EXISTS mode;
