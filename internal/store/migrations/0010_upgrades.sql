-- Moving up a plan mid-length, without losing what is left of the one in force.
--
-- Somebody fourteen days into a month who wants six months had two bad answers
-- before this: pay again and have the days stack, which is an extension nobody
-- asked for and leaves them on the short plan's price per day; or wait for the
-- month to lapse and lose the terminal for however long that takes. Neither is
-- what a person means by "upgrade".
--
-- What they mean is: start the longer plan now, and do not charge me for the
-- days I have already bought. That is two facts an invoice could not carry, so
-- they are columns here rather than arithmetic repeated at both ends.

-- Whether crediting this invoice replaces the current length or adds to it.
--
-- FALSE is every invoice that existed before this migration and every ordinary
-- purchase after it: paid_until moves from whichever is later, now or the
-- expiry already standing, so paying early never throws days away.
--
-- TRUE is an upgrade. The new length begins the moment the transfer lands,
-- because the days it replaces were paid for in the discount rather than kept
-- as time. Crediting reads this column, so the rule lives with the invoice it
-- was quoted against -- not in the config, which can change between the quote
-- and the payment.
ALTER TABLE payment_invoices
    ADD COLUMN IF NOT EXISTS starts_now BOOLEAN NOT NULL DEFAULT FALSE;

-- What the unused days were worth, in micro-USDT, at the moment of the quote.
--
-- Not needed to credit the payment: amount_micro is what has to arrive and it
-- already has the discount in it. It is here so the ledger can answer "why did
-- this person pay 88.41 for a plan priced at 99" a year later, when the plan
-- prices and the daily rate behind the number have both moved on.
ALTER TABLE payment_invoices
    ADD COLUMN IF NOT EXISTS credit_micro BIGINT NOT NULL DEFAULT 0
    CHECK (credit_micro >= 0);
