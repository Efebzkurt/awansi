-- Each account's own wallet, and the deposits moved out of it.
--
-- The wallet is Privy's; what is kept here is enough to find it again and to
-- know whether its owner turned on automatic deposits, which is whether this
-- server's key was added to it. Both are filled in when they turn it on.
ALTER TABLE users ADD COLUMN IF NOT EXISTS wallet_address  TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS privy_wallet_id TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS auto_deposit    BOOLEAN NOT NULL DEFAULT false;

-- Every transfer this server sent from a wallet to Hyperliquid's bridge: what
-- the screen shows as "moved", and what anybody asking where their money went
-- can be shown, transaction by transaction.
CREATE TABLE IF NOT EXISTS deposit_moves (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tx_hash    TEXT NOT NULL,
    -- USDC in millionths, the unit the token itself counts in.
    micro      BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS deposit_moves_user_idx ON deposit_moves (user_id, created_at DESC);
