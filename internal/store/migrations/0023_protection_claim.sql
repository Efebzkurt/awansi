-- Which entries have had their bracket placed.
--
-- The target and the stop an entry carries are placed when it fills, and more
-- than one thing can notice that fill: the order on the stream, the trade in
-- the history, the reconciler, and the order path itself when a limit crosses
-- on arrival. The rule that a bracket is placed once used to live in a map on
-- one account in one process, so two accounts, or a restart, could each place
-- it. The rule lives here now, set by one UPDATE that only one caller can win.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS protected_at timestamptz;

-- Every order that is already over is settled, protected or not. Without this,
-- the first pass after the deploy would read every filled entry with a level
-- on file as unprotected and place brackets over trades that were managed by
-- hand long ago.
UPDATE orders SET protected_at = COALESCE(closed_at, now())
 WHERE protected_at IS NULL
   AND status IN ('filled', 'canceled', 'rejected', 'expired');

-- The entries still waiting for a bracket: what the reconciler and the entry
-- watcher read across every user.
CREATE INDEX IF NOT EXISTS orders_unprotected_entries_idx
    ON orders (venue, symbol)
 WHERE purpose = 'entry' AND NOT reduce_only AND protected_at IS NULL
   AND (take_profit IS NOT NULL OR stop_loss IS NOT NULL);
