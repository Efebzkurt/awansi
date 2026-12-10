-- The terminal is free for everyone and sells nothing, so billing is gone:
-- the subscription expiry on each account, the invoices, the ledger of
-- transfers to the receiving addresses, and where the watcher had read up to.
-- payments goes before payment_invoices because it refers to it.
DROP TABLE IF EXISTS payment_cursors;
DROP TABLE IF EXISTS payments;
DROP TABLE IF EXISTS payment_invoices;
ALTER TABLE users DROP COLUMN IF EXISTS paid_until;

-- Never read or written since accounts moved to handles: the profile the
-- identity provider offered is discarded, not stored.
ALTER TABLE users DROP COLUMN IF EXISTS name;
ALTER TABLE users DROP COLUMN IF EXISTS picture_url;
