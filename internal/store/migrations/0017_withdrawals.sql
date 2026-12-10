-- Every withdrawal sent to Hyperliquid on an account's behalf, signed by its
-- own wallet: where the money was sent and how much, for anybody asking where
-- it went.
CREATE TABLE IF NOT EXISTS withdrawals (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    destination TEXT NOT NULL,
    -- USDC as the signed message wrote it, before Hyperliquid's fee.
    amount      TEXT NOT NULL,
    nonce       BIGINT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS withdrawals_user_idx ON withdrawals (user_id, created_at DESC);
