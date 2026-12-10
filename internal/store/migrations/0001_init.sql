-- Users.
--
-- Supabase owns identity: it runs the login, holds the providers, and issues
-- the tokens. This table is only what *this* application knows about a person
-- that Supabase does not -- which exchange they are pointed at, and whether
-- they have armed live trading.
--
-- There is no sessions table and no identities table. Both existed in an
-- earlier version that ran its own OAuth flow, and both are Supabase's job now.
-- A session here would be a second source of truth about whether somebody is
-- signed in, and the two would eventually disagree.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
    -- Supabase's user id, taken from the token's subject claim. Not generated
    -- here: this row is a local annotation on an account that already exists,
    -- and inventing a second id for it would mean keeping a mapping in step.
    --
    -- The subject rather than the email, because addresses change and, on some
    -- providers, get reassigned. Keying on one would eventually hand somebody
    -- else's terminal -- and their connected exchange keys -- to whoever
    -- inherited their old address.
    id             UUID PRIMARY KEY,

    email          TEXT NOT NULL,
    name           TEXT NOT NULL DEFAULT '',
    picture_url    TEXT NOT NULL DEFAULT '',

    -- Per user, never process-global. The mode that decides whether clicking a
    -- button spends money must not be something one tab can flip for everyone.
    -- Demo is the default and is never inherited from a previous session.
    mode           TEXT NOT NULL DEFAULT 'demo'
                   CHECK (mode IN ('demo', 'live')),

    -- Which connected exchange the terminal is pointed at. NULL means none
    -- chosen yet, which reads as "Binance public data" downstream.
    selected_venue TEXT,

    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Not unique. Two Supabase accounts can legitimately carry the same address --
-- a provider link that was never completed, an address reused after deletion --
-- and a unique constraint here would fail their first request rather than
-- Supabase's signup. The address is for display; the id is the identity.
CREATE INDEX users_email_idx ON users (lower(email));
