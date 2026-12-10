-- Users' exchange API credentials, encrypted.
--
-- Nothing in this table is readable with the database alone. Each row carries
-- its own data key, wrapped under a key derived from the master key and this
-- row's salt, and both layers authenticate the row's user_id, id and venue --
-- see internal/secrets. Copying a row onto another account makes it undecryptable
-- rather than portable.

CREATE TABLE exchange_credentials (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id       UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    venue         TEXT NOT NULL,
    label         TEXT NOT NULL DEFAULT '',

    -- The envelope. key_version names which master key wrapped the data key,
    -- so rotation can proceed row by row instead of all at once.
    key_version   INT   NOT NULL,
    salt          BYTEA NOT NULL,
    wrapped_dek   BYTEA NOT NULL,
    secret_ct     BYTEA NOT NULL,

    -- The only part of a key ever held in the clear: enough to tell two apart
    -- in a list, useless to anyone who reads it.
    api_key_last4 TEXT NOT NULL DEFAULT '',

    -- What the preflight found: which scopes the key has, whether withdrawals
    -- are enabled, whether the account is in hedge mode. Kept so the UI can
    -- explain a refusal without re-querying the venue.
    permissions   JSONB NOT NULL DEFAULT '{}'::jsonb,

    status        TEXT NOT NULL DEFAULT 'unverified'
                  CHECK (status IN ('unverified', 'ok', 'failed', 'revoked')),
    status_note   TEXT NOT NULL DEFAULT '',

    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    verified_at   TIMESTAMPTZ,

    -- One credential per venue per user. A second key for the same exchange
    -- would raise "which one placed this order?" on every fill, and there is no
    -- answer the UI could show that is worth that.
    UNIQUE (user_id, venue)
);

CREATE INDEX exchange_credentials_user_idx ON exchange_credentials (user_id);
