-- One terminal, one owner, on the owner's own machine.
--
-- The terminal was a hosted service once, with sign-in through Privy, a
-- handle per account, an embedded wallet and deposits made for the account.
-- None of that exists any more: the daemon answers only on loopback and its
-- one account is whoever runs it. What identified an account to the service,
-- and what recorded the deposits it made, goes, so nothing in the schema
-- suggests a second user or a sign-in.
--
-- The accounts' trading records stay: orders, fills, history, keys and the
-- workspace. A database that held several accounts keeps them all, and the
-- terminal trades as the oldest (see store.LocalUser).

DROP TABLE IF EXISTS deposit_moves;
DROP TABLE IF EXISTS withdrawals;

DROP INDEX IF EXISTS users_username_lower_key;
DROP INDEX IF EXISTS users_email_idx;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_privy_did_key;

ALTER TABLE users
    DROP COLUMN IF EXISTS username,
    DROP COLUMN IF EXISTS email,
    DROP COLUMN IF EXISTS privy_did,
    DROP COLUMN IF EXISTS wallet_address,
    DROP COLUMN IF EXISTS privy_wallet_id,
    DROP COLUMN IF EXISTS auto_deposit;
