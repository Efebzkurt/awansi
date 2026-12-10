-- Privy's own id for each transfer to the bridge.
--
-- A sponsored transfer is not in a block yet when Privy answers, so its hash
-- is usually unknown when the move is written down. Privy's id is known at
-- once, and the hash is found with it a few seconds later.
ALTER TABLE deposit_moves ADD COLUMN IF NOT EXISTS privy_tx_id TEXT NOT NULL DEFAULT '';
CREATE INDEX IF NOT EXISTS deposit_moves_unhashed_idx ON deposit_moves (privy_tx_id) WHERE tx_hash = '';
