-- 003_spools.sql – spool inventory (phase 12)
--
-- The remaining weight of a spool is never stored: it is the sum of its movements.
-- Existing jobs get no movements, so jobs done before this migration are not deducted.

CREATE TABLE spools (
  id           INTEGER PRIMARY KEY,
  user_id      INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  filament_id  INTEGER NOT NULL,
  number       INTEGER NOT NULL CHECK (number >= 1),  -- counted per filament: "Spule 2"
  label        TEXT,                                  -- optional, e.g. where it is stored
  opened       INTEGER NOT NULL DEFAULT 0 CHECK (opened IN (0, 1)),  -- set by the user; a spool
                                                      -- used by a job counts as opened anyway
  emptied_at   TEXT,                                  -- set when the user marks it as empty
  created_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (id, user_id),
  UNIQUE (filament_id, number),
  FOREIGN KEY (filament_id, user_id) REFERENCES filaments (id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_spools_user ON spools (user_id);

-- grams is signed: positive adds to the spool, negative takes from it.
-- job_id is a plain reference: a composite key with ON DELETE SET NULL would clear user_id too.
-- When a job is deleted its consumption stays, because the filament is gone.
CREATE TABLE spool_movements (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  spool_id    INTEGER NOT NULL,
  job_id      INTEGER REFERENCES jobs (id) ON DELETE SET NULL,
  kind        TEXT    NOT NULL CHECK (kind IN ('added', 'consumed', 'corrected')),
  grams       REAL    NOT NULL,
  note        TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (spool_id, user_id) REFERENCES spools (id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_spool_movements_user ON spool_movements (user_id);
CREATE INDEX idx_spool_movements_spool ON spool_movements (spool_id);
CREATE INDEX idx_spool_movements_job ON spool_movements (job_id);

-- Warn in the filament list below this many grams (0 = never)
ALTER TABLE settings ADD COLUMN low_stock_g INTEGER NOT NULL DEFAULT 200 CHECK (low_stock_g >= 0);
