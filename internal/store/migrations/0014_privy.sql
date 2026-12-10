-- Accounts are Privy's now.
--
-- Privy runs the sign-in and makes every account a wallet, and its user id is a
-- did:privy:... string rather than a UUID. The id column stays a UUID made
-- here, because every other table points at it, and the Privy id becomes a
-- column of its own that the account is found by.
--
-- The accounts that existed before were Supabase's, both of them the
-- developer's own, and there is no Supabase identity left to match them to.
-- They are removed rather than carried as rows nobody can sign in to. Every
-- table that points at users cascades, except payments, which keep their row
-- and lose the link.
DELETE FROM users;

ALTER TABLE users ALTER COLUMN id SET DEFAULT gen_random_uuid();

-- Unique: one Privy account is one terminal account. NOT NULL is safe only
-- because the table was emptied above.
ALTER TABLE users ADD COLUMN privy_did TEXT NOT NULL;
ALTER TABLE users ADD CONSTRAINT users_privy_did_key UNIQUE (privy_did);
