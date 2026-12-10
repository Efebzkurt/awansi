-- The terminal starts charging: 20 USDT buys thirty days.
--
-- There is no card processor here and no wallet either. The daemon watches two
-- addresses it holds no key for, and the only thing that tells it whose payment
-- just landed is the amount: every live invoice reserves a unique one, so a
-- transfer of 20.43 names exactly one person. That makes the uniqueness of a
-- held amount the correctness core of the whole feature, which is why it is a
-- database constraint and not a check in Go.
--
-- What is sold is opening risk. Signing in, the charts, the book, the
-- watchlist, watching an account already connected, and getting out of a
-- position are all free and stay free. Nothing here can lock somebody out of
-- their own money.

-- Expiry rides on the user row rather than a subscriptions table.
--
-- The reason is mechanical: the request path re-reads this row on every
-- authenticated call and the socket re-reads it every sixty seconds, so one
-- column here is the entitlement everywhere, freshly read, at no extra query.
-- NULL means this account has never paid; a past timestamp means it lapsed.
-- The history a subscriptions table would have held is in payments below,
-- which is the better ledger anyway: it records what was paid, not what was
-- granted.
ALTER TABLE users ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ;

-- An invoice is not a bill. It is a reservation of an amount: 20.43 on Tron
-- means this person and nobody else, which is the entire matching scheme.
CREATE TABLE IF NOT EXISTS payment_invoices (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    chain          TEXT NOT NULL CHECK (chain IN ('trc20', 'bep20')),

    -- The address as it was when this invoice was made. Copied rather than
    -- looked up, because a deployment's address can change and an invoice has
    -- to keep saying where its money was actually sent.
    pay_to         TEXT NOT NULL,

    -- Micro-USDT, integer. The two chains carry different decimals -- six on
    -- Tron, eighteen on BSC -- and this column holds what a person pays rather
    -- than what a contract stores. Money is never a float here, on any path.
    amount_micro   BIGINT NOT NULL CHECK (amount_micro > 0),
    days           INTEGER NOT NULL CHECK (days > 0),

    status         TEXT NOT NULL DEFAULT 'open'
                   CHECK (status IN ('open', 'paid', 'expired')),

    -- Whether this amount is still unusable by anybody else.
    --
    -- Deliberately separate from status, and deliberately a boolean rather than
    -- a comparison against reserved_until: a partial index predicate has to be
    -- immutable and now() is not, so a reaper flips this and the index stays
    -- exact. A PAID invoice keeps holding its amount too -- somebody who sends
    -- twice must not have the second transfer credited to the next person
    -- given that amount.
    amount_held    BOOLEAN NOT NULL DEFAULT TRUE,

    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- When the page stops waiting and offers a fresh amount.
    expires_at     TIMESTAMPTZ NOT NULL,
    -- When the amount goes back into circulation, a day later. That gap is the
    -- quarantine: a payment that arrives after the countdown ran out still
    -- credits the person who sent it rather than whoever holds the amount next.
    reserved_until TIMESTAMPTZ NOT NULL,

    tx_hash        TEXT NOT NULL DEFAULT '',
    paid_at        TIMESTAMPTZ,

    CHECK (reserved_until >= expires_at)
);

-- The constraint everything rests on. Two live invoices cannot hold one amount
-- on one chain, so the amount really is an identity, and two people creating an
-- invoice in the same millisecond are decided here rather than by a
-- check-then-write in Go that would let them both win.
CREATE UNIQUE INDEX IF NOT EXISTS payment_invoices_held_amount_key
    ON payment_invoices (chain, amount_micro) WHERE amount_held;

-- One open invoice per person. Switching chain expires the old one instead of
-- holding two amounts for somebody who is only going to pay once.
CREATE UNIQUE INDEX IF NOT EXISTS payment_invoices_one_open_key
    ON payment_invoices (user_id) WHERE status = 'open';

CREATE INDEX IF NOT EXISTS payment_invoices_user_idx
    ON payment_invoices (user_id, created_at DESC);

-- The reaper's working set.
CREATE INDEX IF NOT EXISTS payment_invoices_held_idx
    ON payment_invoices (reserved_until) WHERE amount_held;

-- Every inbound transfer, matched or not.
--
-- One table rather than a payments table and an orphans table: an orphan is a
-- payment with no invoice, which is a NULL and not a different kind of thing.
-- Keeping the unmatched ones is the point -- when somebody says they paid and
-- got nothing, this table is the answer, and a manual grant is what is done
-- about it.
CREATE TABLE IF NOT EXISTS payments (
    id            BIGSERIAL PRIMARY KEY,
    chain         TEXT NOT NULL CHECK (chain IN ('trc20', 'bep20')),
    tx_hash       TEXT NOT NULL,
    -- One transaction can carry several transfers. The log index tells them
    -- apart on BSC; Tron's listing has no such field, so it is zero there and
    -- two identical transfers inside one Tron transaction would credit once.
    -- That is an under-credit, which is an email, rather than an over-credit,
    -- which is money. The direction is chosen.
    log_index     INTEGER NOT NULL DEFAULT 0,
    from_address  TEXT NOT NULL DEFAULT '',
    amount_micro  BIGINT NOT NULL,
    -- The value exactly as the chain said it, in that token's own decimals.
    -- Kept verbatim because what settles a disputed payment is what the chain
    -- actually reported, not what this service made of it.
    raw_value     TEXT NOT NULL DEFAULT '',
    block_number  BIGINT NOT NULL DEFAULT 0,
    chain_time    TIMESTAMPTZ,
    seen_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

    invoice_id    UUID REFERENCES payment_invoices(id) ON DELETE SET NULL,
    -- Kept even when invoice_id is NULL -- a second send against an invoice
    -- already paid still names somebody, and that turns "who is this from?"
    -- into a reply instead of an investigation.
    user_id       UUID REFERENCES users(id) ON DELETE SET NULL,
    credited_days INTEGER NOT NULL DEFAULT 0,
    note          TEXT NOT NULL DEFAULT ''
);

-- One transfer credits once, ever. The poller deliberately rescans an overlap
-- on every tick so a missed minute heals itself, and this is what makes
-- rescanning free instead of dangerous. Same discipline as the order path,
-- where a double click collides with a unique constraint rather than placing a
-- second order.
CREATE UNIQUE INDEX IF NOT EXISTS payments_tx_key
    ON payments (chain, tx_hash, log_index);

CREATE INDEX IF NOT EXISTS payments_orphan_idx
    ON payments (seen_at DESC) WHERE invoice_id IS NULL;

-- How far the poller has read.
--
-- An optimisation, never a correctness mechanism: it exists so a restart does
-- not re-read a chain from its beginning. Re-reading is always safe, which is
-- why the poller rewinds a little on every tick. Tron pages by block timestamp
-- because TronGrid's REST takes one; BSC pages by block number because
-- eth_getLogs takes a range.
CREATE TABLE IF NOT EXISTS payment_cursors (
    chain      TEXT PRIMARY KEY CHECK (chain IN ('trc20', 'bep20')),
    last_ms    BIGINT NOT NULL DEFAULT 0,
    last_block BIGINT NOT NULL DEFAULT 0,
    last_ok_at TIMESTAMPTZ,
    last_error TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
