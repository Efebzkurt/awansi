-- The early access program: six months free for the people who apply now.
--
-- Every row is one account that applied, which makes this table the list of
-- who came in through the program, for as long as anybody wants to know. It is
-- kept after the grant rather than cleared by it.
--
-- An application is answered by the daemon on its own, 18 hours after it was made:
-- the days go onto paid_until and granted_at is set, in one statement, so an
-- application is never granted twice and never marked granted without the days.
--
-- One row per account. Applying again changes the email and nothing else, so it
-- never moves somebody's day back.
CREATE TABLE IF NOT EXISTS beta_claims (
    user_id     UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

    -- Where to reach them about it. Their Google address unless they gave
    -- another, which is why it is a column of its own rather than users.email.
    email       TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),

    claimed_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

    -- When the grant is due. Stored rather than derived from claimed_at, so
    -- the delay can change for new applications without moving old ones.
    grant_at    TIMESTAMPTZ NOT NULL DEFAULT now() + interval '18 hours',

    -- How many days the grant is worth, fixed at the moment they applied.
    days        INTEGER NOT NULL DEFAULT 183 CHECK (days > 0),

    granted_at  TIMESTAMPTZ
);

-- What the daemon asks every few minutes: which applications are due.
CREATE INDEX IF NOT EXISTS beta_claims_due
    ON beta_claims (grant_at) WHERE granted_at IS NULL;
