-- A name of the user's own, and the end of carrying Google's.
--
-- What a person is called here is now a handle they picked, not the name on
-- their Google account: this is a trading terminal, and the first thing anybody
-- does with a real name on one is regret it. The handle is generated on sight
-- so nobody has to invent one before they can look at a chart, and can be
-- changed once they care.
--
-- The name and picture columns stay for now but are emptied and no longer
-- written. Dropping a column is the kind of migration that wants its own
-- deploy; what matters today is that neither leaves this database again.

ALTER TABLE users ADD COLUMN username TEXT;

-- Existing rows get the same shape of handle the daemon generates, derived from
-- their id so a rerun is idempotent.
UPDATE users
   SET username = 'user_' || substr(md5(id::text), 1, 12)
 WHERE username IS NULL;

UPDATE users SET name = '', picture_url = '' WHERE name <> '' OR picture_url <> '';

ALTER TABLE users ALTER COLUMN username SET NOT NULL;

-- Case-insensitively unique: two handles that differ only in case are one
-- handle as far as a reader is concerned, and impersonation lives in that gap.
CREATE UNIQUE INDEX users_username_lower_key ON users (lower(username));
