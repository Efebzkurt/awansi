-- The lock is gone.
--
-- It was the last thing left of the DEMO/LIVE switch: a per-account flag that
-- refused orders until its owner turned it off. Sign-in is the gate now -- the
-- terminal is behind a landing page and an account, and a key has to be
-- connected before anything can be sent -- so a second gate inside the terminal
-- was one more state to be wrong about rather than a defence.
--
-- What replaced it, and where to look for it: nothing on the server. The
-- deliberate act is signing in and connecting a key; the fat-finger guard is
-- that every entry from the chart needs a modifier key held down first.

ALTER TABLE users DROP COLUMN IF EXISTS armed;
