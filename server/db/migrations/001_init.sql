-- 001_init.sql – initial schema (see docs/PLAN.md, section 4)
--
-- Conventions:
--   * money in integer cents (*_ct), percentages as REAL fractions (0.10 = 10 %)
--   * exception: the unit rates electricity_ct_per_kwh and maintenance_ct_per_hour are REAL,
--     because they have fractional cents (e.g. 32.47 ct/kWh, 0.5 ct/h); they are rates,
--     not amounts of money
--   * timestamps as ISO 8601 text in UTC
--   * every table holding user data has user_id with ON DELETE CASCADE and an index on it
--   * printers, filaments and customers have UNIQUE (id, user_id) so jobs can reference them
--     with a composite foreign key: a job can never point to another user's printer/customer

-- ---------------------------------------------------------------------------
-- Accounts & authentication
-- ---------------------------------------------------------------------------

CREATE TABLE users (
  id             INTEGER PRIMARY KEY,
  email          TEXT    NOT NULL UNIQUE COLLATE NOCASE,
  display_name   TEXT    NOT NULL,
  password_hash  TEXT,                 -- NULL for accounts that only use Google sign-in
  role           TEXT    NOT NULL DEFAULT 'user' CHECK (role IN ('admin', 'user')),
  is_active      INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  created_at     TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  last_login_at  TEXT
);

-- External identity providers (Google, phase 9)
CREATE TABLE auth_identities (
  id                INTEGER PRIMARY KEY,
  user_id           INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  provider          TEXT    NOT NULL CHECK (provider IN ('google')),
  provider_subject  TEXT    NOT NULL,
  email             TEXT,
  created_at        TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (provider, provider_subject)
);
CREATE INDEX idx_auth_identities_user ON auth_identities (user_id);

-- id = SHA-256 hash (hex) of the 32-byte random token in the cookie
CREATE TABLE sessions (
  id          TEXT    PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT    NOT NULL,
  user_agent  TEXT
);
CREATE INDEX idx_sessions_user ON sessions (user_id);
CREATE INDEX idx_sessions_expires ON sessions (expires_at);

CREATE TABLE invites (
  id          INTEGER PRIMARY KEY,
  token_hash  TEXT    NOT NULL UNIQUE,  -- SHA-256 hash (hex) of the token in the link
  email       TEXT,                     -- optional: invite bound to this address
  created_by  INTEGER REFERENCES users (id) ON DELETE SET NULL,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  expires_at  TEXT    NOT NULL,
  used_at     TEXT,
  used_by     INTEGER REFERENCES users (id) ON DELETE SET NULL
);
CREATE INDEX idx_invites_created_by ON invites (created_by);

-- ---------------------------------------------------------------------------
-- Per-user settings
-- ---------------------------------------------------------------------------

CREATE TABLE settings (
  user_id                  INTEGER PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  currency                 TEXT    NOT NULL DEFAULT 'EUR',
  electricity_ct_per_kwh   REAL    NOT NULL DEFAULT 35 CHECK (electricity_ct_per_kwh >= 0),
  labor_ct_per_hour        INTEGER NOT NULL DEFAULT 0 CHECK (labor_ct_per_hour >= 0),
  vat_rate                 REAL    NOT NULL DEFAULT 0.19 CHECK (vat_rate >= 0 AND vat_rate < 1),
  small_business           INTEGER NOT NULL DEFAULT 0 CHECK (small_business IN (0, 1)),
  default_markup           REAL    NOT NULL DEFAULT 0 CHECK (default_markup >= 0),
  default_marketplace_fee  REAL    NOT NULL DEFAULT 0
                           CHECK (default_marketplace_fee >= 0 AND default_marketplace_fee < 1),
  default_packaging_ct     INTEGER NOT NULL DEFAULT 0 CHECK (default_packaging_ct >= 0),
  min_price_ct             INTEGER NOT NULL DEFAULT 0 CHECK (min_price_ct >= 0),
  rounding                 TEXT    NOT NULL DEFAULT 'none'
                           CHECK (rounding IN ('none', '0.10', '0.50', '1.00', 'x.90', 'x.99')),
  material_waste           REAL    NOT NULL DEFAULT 0 CHECK (material_waste >= 0),
  company_name             TEXT,
  company_address          TEXT,
  quote_footer             TEXT,
  updated_at               TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- ---------------------------------------------------------------------------
-- Libraries: printers, filaments, customers
-- ---------------------------------------------------------------------------

CREATE TABLE printers (
  id                       INTEGER PRIMARY KEY,
  user_id                  INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name                     TEXT    NOT NULL,
  purchase_price_ct        INTEGER NOT NULL DEFAULT 0 CHECK (purchase_price_ct >= 0),
  upgrades_ct              INTEGER NOT NULL DEFAULT 0 CHECK (upgrades_ct >= 0),
  lifetime_hours           INTEGER NOT NULL CHECK (lifetime_hours > 0),
  avg_power_w              INTEGER NOT NULL DEFAULT 0 CHECK (avg_power_w >= 0),
  maintenance_ct_per_hour  REAL    NOT NULL DEFAULT 0 CHECK (maintenance_ct_per_hour >= 0),
  failure_rate             REAL    NOT NULL DEFAULT 0 CHECK (failure_rate >= 0 AND failure_rate < 1),
  notes                    TEXT,
  is_default               INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  archived                 INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at               TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at               TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (id, user_id)
);
CREATE INDEX idx_printers_user ON printers (user_id);
-- at most one default printer per user
CREATE UNIQUE INDEX idx_printers_one_default ON printers (user_id) WHERE is_default = 1;

CREATE TABLE filaments (
  id              INTEGER PRIMARY KEY,
  user_id         INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name            TEXT    NOT NULL,
  brand           TEXT,
  material        TEXT    NOT NULL DEFAULT 'PLA'
                  CHECK (material IN ('PLA', 'PETG', 'ASA', 'ABS', 'TPU', 'PA', 'PC', 'other')),
  color           TEXT,
  spool_price_ct  INTEGER NOT NULL CHECK (spool_price_ct >= 0),
  spool_weight_g  INTEGER NOT NULL DEFAULT 1000 CHECK (spool_weight_g > 0),
  density_g_cm3   REAL    CHECK (density_g_cm3 IS NULL OR density_g_cm3 > 0),
  notes           TEXT,
  archived        INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at      TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (id, user_id)
);
CREATE INDEX idx_filaments_user ON filaments (user_id);

CREATE TABLE customers (
  id          INTEGER PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name        TEXT    NOT NULL,
  email       TEXT,
  address     TEXT,
  notes       TEXT,
  created_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (id, user_id)
);
CREATE INDEX idx_customers_user ON customers (user_id);

-- ---------------------------------------------------------------------------
-- Jobs
-- ---------------------------------------------------------------------------

CREATE TABLE jobs (
  id                       INTEGER PRIMARY KEY,
  user_id                  INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  customer_id              INTEGER,
  title                    TEXT    NOT NULL,
  status                   TEXT    NOT NULL DEFAULT 'draft'
                           CHECK (status IN ('draft', 'quote', 'order', 'done', 'cancelled')),
  printer_id               INTEGER,
  quantity                 INTEGER NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  parts_per_plate          INTEGER NOT NULL DEFAULT 1 CHECK (parts_per_plate >= 1),
  print_minutes_per_plate  REAL    NOT NULL DEFAULT 0 CHECK (print_minutes_per_plate >= 0),
  prep_minutes_per_plate   REAL    NOT NULL DEFAULT 0 CHECK (prep_minutes_per_plate >= 0),
  post_minutes_per_part    REAL    NOT NULL DEFAULT 0 CHECK (post_minutes_per_part >= 0),
  markup                   REAL    NOT NULL DEFAULT 0 CHECK (markup >= 0),
  marketplace_fee          REAL    NOT NULL DEFAULT 0
                           CHECK (marketplace_fee >= 0 AND marketplace_fee < 1),
  packaging_ct_per_part    INTEGER NOT NULL DEFAULT 0 CHECK (packaging_ct_per_part >= 0),
  discount                 REAL    NOT NULL DEFAULT 0 CHECK (discount >= 0 AND discount < 1),
  overrides_json           TEXT,   -- values that differ from defaults for this job only
  snapshot_json            TEXT,   -- frozen printer/filament/settings values at save time
  result_json              TEXT,   -- calculation result at save time
  source_file_name         TEXT,
  notes                    TEXT,
  created_at               TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at               TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (printer_id, user_id) REFERENCES printers (id, user_id),
  FOREIGN KEY (customer_id, user_id) REFERENCES customers (id, user_id)
);
CREATE INDEX idx_jobs_user ON jobs (user_id);
CREATE INDEX idx_jobs_user_status ON jobs (user_id, status);
CREATE INDEX idx_jobs_printer ON jobs (printer_id);
CREATE INDEX idx_jobs_customer ON jobs (customer_id);

-- Several filaments per job (AMS / multi-color)
CREATE TABLE job_filaments (
  id               INTEGER PRIMARY KEY,
  job_id           INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  filament_id      INTEGER NOT NULL REFERENCES filaments (id),
  grams_per_plate  REAL    NOT NULL CHECK (grams_per_plate >= 0)
);
CREATE INDEX idx_job_filaments_job ON job_filaments (job_id);
CREATE INDEX idx_job_filaments_filament ON job_filaments (filament_id);

-- Extra items: magnets, heat-set inserts …
CREATE TABLE job_extras (
  id             INTEGER PRIMARY KEY,
  job_id         INTEGER NOT NULL REFERENCES jobs (id) ON DELETE CASCADE,
  label          TEXT    NOT NULL,
  quantity       REAL    NOT NULL DEFAULT 1 CHECK (quantity >= 0),
  unit_price_ct  INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_ct >= 0),
  per            TEXT    NOT NULL DEFAULT 'job' CHECK (per IN ('part', 'job'))
);
CREATE INDEX idx_job_extras_job ON job_extras (job_id);
