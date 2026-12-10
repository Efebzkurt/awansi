-- The early access program is over: the terminal is free for everyone, so
-- there is nothing to apply for and nothing to grant. Its applications go
-- with it. Any days already granted stay on the users they were granted to.
DROP INDEX IF EXISTS beta_claims_due;
DROP TABLE IF EXISTS beta_claims;
