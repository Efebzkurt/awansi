-- Which account under a key is traded.
--
-- One Propr key reads every challenge its owner holds, and Propr lets them
-- move between them. The terminal picked one by a rule (the newest paid), so
-- a second challenge could not be traded without ending the first. The pick
-- is kept here, with the key, because what trades with no tab open (held
-- breakout entries, brackets) has to trade the same account the page does.
-- Empty is the automatic choice.
ALTER TABLE exchange_credentials ADD COLUMN IF NOT EXISTS account TEXT NOT NULL DEFAULT '';
