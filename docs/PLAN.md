# Project plan: 3D print cost calculator

Last updated: 2026-12-22

## 1. Goal

A cost calculator for 3D printing jobs that beats the well-known online calculators
(Prusa price calculator, Leckerstecker, raspberry.tips). They can calculate, but they save nothing,
allow only one filament per job and don't handle quantities properly.

**What this app does better:**

| Feature | Prusa | Leckerstecker | raspberry.tips | This app |
|---|---|---|---|---|
| Own accounts, separated data | – | – | – | ✅ |
| Multiple saved printers | – | – | model picker | ✅ |
| Filament library | – | – | – | ✅ |
| Multiple filaments per job (AMS / multi-color) | – | – | – | ✅ |
| G-code import | ✅ | – | – | ✅ + Bambu/Orca .3mf |
| Parts per plate vs. quantity | – | – | – | ✅ |
| Failure rate, wear, labor | ✅ | – | ✅ | ✅ (per printer) |
| Markup, marketplace fee, minimum price, rounding | – | – | partly | ✅ |
| VAT / German small business rule (§19 UStG) | VAT | – | – | ✅ |
| Saved jobs, quote as PDF, CSV export | – | – | – | ✅ |

## 2. Decisions

- **Accounts:** invite only. The admin creates invite links.
- **Google sign-in:** later (phase 9). The data model is prepared for it **now** (table `auth_identities`).
- **Reverse proxy:** Traefik already runs on the VPS as container `traefik-traefik-1` in **host network mode** (listens on :80/:443). Docker provider with `exposedbydefault=false`, entrypoints `web` (redirects to HTTPS) and `websecure`, cert resolver `letsencrypt` (HTTP challenge). There is **no shared proxy network**: Traefik reaches containers via their IP on the project's own bridge network. The app only gets Traefik labels and publishes no ports.
- **Existing app on the same VPS:** `arbeitszeit` (`zeit.julian-schirmer.eu`, compose project in `/docker/arbeitszeit`). Use it as the reference for labels.
- **Domain:** `3dprint.13861688.xyz` (DNS record set up by the owner on 2026-12-21).
- **Hosting:** Hostinger VPS with Docker template. One Docker container, SQLite file in a volume.
- **Images:** GitHub Actions builds the image and pushes it to GHCR (`ghcr.io/js-diy2019/3d_print_calc`). The VPS only pulls the image, so it works with Hostinger Docker Manager and needs no build tools on the server.
- **Language:** repository content in English, UI in German (via i18n file), conversation with the owner in German.
- **Development:** Claude Code writes the code following this plan, phase by phase.

## 3. Folder structure

```
3d_print_calc/
├── CLAUDE.md
├── docs/PLAN.md
├── Dockerfile
├── docker-compose.yml
├── .env.example
├── package.json
├── server/
│   ├── index.js            # start the Express app
│   ├── app.js              # build the app (usable in tests without a port)
│   ├── config.js           # read + validate environment variables
│   ├── db/
│   │   ├── index.js        # open better-sqlite3, WAL, foreign_keys=ON
│   │   └── migrations/     # 001_init.sql, 002_..., run in order
│   ├── auth/               # sessions, passwords, invites, (later Google)
│   ├── routes/             # printers.js, filaments.js, settings.js, jobs.js, admin.js
│   ├── middleware/         # requireAuth, requireAdmin, rateLimit, errorHandler
│   └── cli.js              # e.g. "create-admin", "backup"
├── shared/
│   └── calc.js             # calculation logic, pure functions, no dependencies
├── public/
│   ├── index.html
│   ├── css/app.css
│   ├── vendor/             # fflate, filament catalog (local copies, no CDN)
│   └── js/
│       ├── app.js          # router (hash routing), auth state
│       ├── api.js          # fetch wrapper
│       ├── format.js       # German formatting for euros, time, grams
│       ├── i18n/de.js      # all UI strings
│       ├── views/          # calculator.js, printers.js, filaments.js, jobs.js, settings.js, admin.js, login.js
│       └── import/         # gcode-parser.js, threemf-parser.js
└── test/
    ├── calc.test.js
    ├── isolation.test.js
    ├── auth.test.js
    ├── import.test.js
    └── fixtures/           # trimmed sample G-code files for parser tests
```

## 4. Data model (SQLite)

All money in **cents** (INTEGER). Percentages as REAL (e.g. `0.10` = 10 %).
Exception: the unit rates `electricity_ct_per_kwh` and `maintenance_ct_per_hour` are REAL, because they have fractional cents (e.g. 32.47 ct/kWh, 0.5 ct/h).
Every user table has `user_id` with `ON DELETE CASCADE` and an index on it.

```sql
users            (id, email UNIQUE, display_name, password_hash NULL, role 'admin'|'user',
                  is_active, created_at, last_login_at)

auth_identities  (id, user_id, provider 'google', provider_subject, email, created_at,
                  UNIQUE(provider, provider_subject))          -- used from phase 9

sessions         (id TEXT PK  -- SHA-256 hash of a 32-byte random token,
                  user_id, created_at, expires_at, user_agent)

invites          (id, token_hash, email NULL, created_by, created_at, expires_at,
                  used_at NULL, used_by NULL)

settings         (user_id PK, currency 'EUR', electricity_ct_per_kwh, labor_ct_per_hour,
                  vat_rate, small_business BOOL,  -- §19 UStG: no VAT shown
                  default_markup, default_marketplace_fee, default_packaging_ct,
                  min_price_ct, rounding 'none'|'0.10'|'0.50'|'1.00'|'x.90'|'x.99',
                  material_waste, low_stock_g, company_name, company_address, quote_footer)

printers         (id, user_id, name, purchase_price_ct, upgrades_ct, lifetime_hours,
                  avg_power_w, maintenance_ct_per_hour, failure_rate, notes,
                  is_default, archived, created_at, updated_at)

filaments        (id, user_id, name, brand, material 'PLA'|'PETG'|'ASA'|'ABS'|'TPU'|'PA'|'PC'|'other',
                  color, color_hex NULL, spool_price_ct, spool_weight_g, density_g_cm3 NULL,
                  notes, archived, created_at, updated_at)

spools           (id, user_id, filament_id, number,      -- numbered per filament: "Spule 2"
                  label NULL, opened, emptied_at NULL, created_at, updated_at)

spool_movements  (id, user_id, spool_id, job_id NULL, kind 'added'|'consumed'|'corrected',
                  grams,               -- signed; the remaining weight is the sum
                  note NULL, created_at)

customers        (id, user_id, name, email, address, notes)    -- optional, phase 6

jobs             (id, user_id, customer_id NULL, title,
                  status 'draft'|'quote'|'order'|'done'|'cancelled',
                  printer_id, quantity, parts_per_plate,
                  print_minutes_per_plate, prep_minutes_per_plate, post_minutes_per_part,
                  markup, marketplace_fee, packaging_ct_per_part, discount,
                  overrides_json,      -- values that differ from defaults for this job only
                  snapshot_json,       -- frozen printer/filament/settings values at save time
                  result_json,         -- calculation result at save time
                  source_file_name, notes, created_at, updated_at)

job_filaments    (id, job_id, filament_id, grams_per_plate)    -- several per job

job_extras       (id, job_id, label, quantity, unit_price_ct, per 'part'|'job')  -- magnets, heat-set inserts …
```

**Important – snapshot:** when a job is saved, the prices used (filament €/kg, electricity price, printer values)
are frozen in `snapshot_json`. If the user changes a filament price later, an old quote stays unchanged.
A "Recalculate with current prices" button updates the snapshot on purpose.

## 5. Calculation logic (`shared/calc.js`)

One pure function `calculateJob(input) → result`. No database, no DOM. Calculate in cents as floats,
round only at the end.

**Terms:** `plates = ceil(quantity / parts_per_plate)` · `hours = plates × print_minutes_per_plate / 60`

| Item | Formula |
|---|---|
| Material | Σ (grams per plate × plates) × spool price / spool weight × (1 + waste) |
| Electricity | avg_power_w × hours / 1000 × electricity price |
| Machine | ((purchase price + upgrades) / lifetime hours + maintenance per hour) × hours |
| Failure allowance | (material + electricity + machine) × printer failure rate |
| Labor | (prep per plate × plates + post-processing per part × quantity) / 60 × hourly rate |
| Extras | Σ quantity × unit price (× quantity of parts if "per part") |
| **Cost** | sum of all items above |
| Packaging | packaging_ct_per_part × quantity |
| Net before rounding | (cost × (1 + markup) + packaging) / (1 − marketplace fee) × (1 − discount) |
| Net | max(minimum price, rounded by rounding rule) |
| VAT | net × vat_rate, **0 for small business** |
| **Gross** | net + VAT |

The result contains: every item separately, cost, net, VAT, gross, **price per part**, profit (net − cost − fee),
profit margin in %, total print time, total material in grams, number of plates.

**Required tests (`test/calc.test.js`):**
- Recalculate an example from raspberry.tips with the same inputs → same partial amounts
- quantity = 10, parts_per_plate = 4 → 3 plates, prep counted 3×, post-processing 10×
- Two filaments with different prices are calculated separately
- Small business → VAT = 0
- Minimum price applies when net is below it
- Every rounding rule (e.g. 12.34 € with "x.90" → 12.90 €)
- Invalid input (negative values, parts_per_plate = 0, fee ≥ 100 %) throws a clear error

## 6. API (all JSON, all under `/api`)

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/login` | email + password |
| POST | `/api/auth/logout` | |
| GET | `/api/auth/me` | current user |
| GET | `/api/invites/:token` | check invite |
| POST | `/api/invites/:token/accept` | create account (name, password) |
| GET/PUT | `/api/settings` | own settings |
| GET/POST | `/api/printers` | list / create |
| GET/PUT/DELETE | `/api/printers/:id` | |
| GET/POST | `/api/filaments` | |
| GET/PUT/DELETE | `/api/filaments/:id` | |
| GET/POST | `/api/spools` | list (filter: filamentId), opened ones first / add |
| GET/PUT/DELETE | `/api/spools/:id` | delete only if no job used it |
| GET | `/api/spools/:id/movements` | history |
| POST | `/api/spools/:id/correct` | set the actual remaining weight |
| POST | `/api/spools/:id/empty` | mark as empty |
| POST | `/api/calc` | calculate without saving (the frontend also calculates live locally) |
| GET/POST | `/api/jobs` | list (filter: status, search) / create |
| GET/PUT/DELETE | `/api/jobs/:id` | status `done` deducts from `spoolIds` (left out: suggested spools) |
| POST | `/api/jobs/:id/duplicate` | |
| POST | `/api/jobs/:id/recalculate` | refresh snapshot with current prices |
| GET | `/api/jobs/export.csv` | |
| GET/POST | `/api/admin/invites` | admin only |
| DELETE | `/api/admin/invites/:id` | revoke invite |
| GET | `/api/admin/users` | admin only |
| PATCH | `/api/admin/users/:id` | deactivate / reactivate |
| GET | `/healthz` | Docker health check |

Foreign or non-existent IDs → always **404** (never 403, so IDs can't be probed).

## 7. Security

- Passwords with **argon2id**, minimum length 10 characters
- Session cookie: `HttpOnly`, `Secure`, `SameSite=Lax`, 30 days, token stored only as SHA-256 hash
- CSRF: state-changing requests only with `Content-Type: application/json` + check of the `Origin` header against `APP_URL`
- Rate limit on login and invite acceptance (e.g. 10 attempts / 15 min per IP)
- `helmet` for security headers, strict Content Security Policy (no external scripts)
- Invite token: 32 random bytes, stored only as hash, valid 7 days, single use
- `app.set('trust proxy', 1)` because Traefik sits in front
- File import is parsed **in the browser**; the file itself is never uploaded (no large uploads, no storage needed)

## 8. File import (in the browser)

Read metadata only. For large files read only the start and end (`file.slice`), not the whole file.

| Source | Where time and weight are |
|---|---|
| PrusaSlicer / OrcaSlicer `.gcode` | comments at the end: `; estimated printing time (normal mode) = 1h 23m 4s`, `; filament used [g] = 12.34, 5.67` (several values = several extruders) |
| Bambu Studio `.gcode` | header block `; HEADER_BLOCK_START` … `; total estimated time: …`, `; total filament weight [g] : …` |
| Cura `.gcode` | `;TIME:4983` (seconds), `;Filament used: 1.234m` → convert to grams using 1.75 mm diameter and the filament's density |
| Bambu / Orca `.gcode.3mf` (exported sliced file; a saved project has no such values, see phase 10) | ZIP file: `Metadata/slice_info.config` (XML) with `prediction` (seconds) and `weight` per plate and filament |
| Prusa `.bgcode` | binary format – **not in phase 5**, only show a hint "Please export as .gcode" |

For ZIP: library `fflate` (small, no dependencies), served locally from `public/vendor/`, not from a CDN.
After import: show the detected values; the user maps each detected extruder to a filament from their library.

## 9. User interface (pages)

1. **Login** / **Accept invite**
2. **Calculator** (home page): inputs on the left, live breakdown on the right as a stacked bar + table.
   Big final price and price per part at the top. Import a file via drag & drop or button. Button "Save as job".
3. **Jobs:** list with status filter and search; open, duplicate, delete, CSV export
4. **Quote:** print view of a job (own `@media print` CSS) with company name, address, line items, VAT or §19 note → "Save as PDF" in the browser
5. **Printers** and **Filaments:** lists with forms; archive instead of delete when used in jobs. Each filament has a page with its spools
6. **Settings:** electricity price, hourly rate, VAT / small business, default markup, rounding, company details for quotes
7. **Admin:** create invite (copy link), open invites, user list, deactivate user

On first login: short setup wizard "1. electricity price → 2. first printer → 3. first filament",
with sensible suggested values (e.g. 0.35 €/kWh, Bambu Lab P1S approx. 110 W, PLA 20 €/kg).

## 10. Docker & Traefik

**Dockerfile:** multi-stage, `node:22-bookworm-slim` (native modules `better-sqlite3` and `argon2`), runs as user `node`,
`HEALTHCHECK` on `/healthz`, migrations run automatically on start.

**docker-compose.yml (skeleton):**

```yaml
services:
  app:
    image: ghcr.io/js-diy2019/3d_print_calc:${APP_VERSION:-latest}
    build: .   # used only for local development
    restart: unless-stopped
    env_file: .env
    volumes:
      - data:/app/data
    # no "ports:" – Traefik (host network mode) reaches the container directly
    labels:
      - traefik.enable=true
      - traefik.http.routers.printcalc.rule=Host(`${APP_HOST}`)
      - traefik.http.routers.printcalc.entrypoints=websecure
      - traefik.http.routers.printcalc.tls=true
      - traefik.http.routers.printcalc.tls.certresolver=letsencrypt
      - traefik.http.services.printcalc.loadbalancer.server.port=3000
volumes:
  data:
```

Do **not** add an external Traefik network – none exists on this VPS. Compose creates the default network `<project>_default` automatically.
Deploy the compose project in `/docker/printcalc` (same convention as `/docker/arbeitszeit`).

**.env.example:**

```
APP_HOST=3dprint.13861688.xyz
APP_URL=https://3dprint.13861688.xyz
SESSION_DAYS=30
# Later, for Google sign-in:
# GOOGLE_CLIENT_ID=
# GOOGLE_CLIENT_SECRET=
```

**Create the first admin:** `docker compose exec app node server/cli.js create-admin you@example.com`
→ prompts for a password or prints a one-time invite link.

**Update on the VPS:** in Hostinger Docker Manager use "Update" / redeploy, or via SSH `docker compose pull && docker compose up -d`.
Fallback without GHCR: `git pull && docker compose up -d --build`.

**Backup:** `server/cli.js backup` creates `data/backups/YYYY-MM-DD.sqlite` via SQLite online backup and keeps the last 14.
Run it daily via cron on the VPS (command goes into the README).

## 11. Phases (order for Claude Code)

Each phase = one pull request. Times are rough estimates for Claude Code.

### Phase 1 – Skeleton (approx. 30 min)
- [x] `package.json`, eslint, prettier, vitest, folder structure
- [x] Express app with `/healthz`, static serving of `public/`
- [x] Open SQLite, migration system, `001_init.sql` with **all** tables from section 4
- [x] Dockerfile, docker-compose.yml, .env.example, README (run locally + on VPS)
- [x] GitHub Actions workflow: on push to `main` and on tags `v*`, build the image (linux/amd64) and push to GHCR as `latest` and the tag; make the package public
- **Done when:** `docker compose up` starts, `/healthz` returns `{"ok":true}`, `npm test` runs (even with only 1 test)

### Phase 2 – Calculation logic (approx. 30 min)
- [x] `shared/calc.js` as in section 5
- [x] all required tests from section 5
- **Done when:** all tests pass, no dependency on server or browser

### Phase 3 – Login & invites (approx. 45 min)
- [x] Sessions, login, logout, `me`
- [x] CLI `create-admin`
- [x] Admin: create/revoke invite, deactivate user
- [x] Accept invite → create account + default settings
- [x] Rate limit, helmet, origin check
- [x] Tests: wrong/correct login, expired/used invite, deactivated user can't log in, non-admin gets 404 on admin routes
- **Done when:** sign-up is only possible with an invite and all auth tests pass

### Phase 4 – Printers, filaments, settings (approx. 45 min)
- [x] API + validation with zod
- [x] Frontend pages incl. base layout, navigation, login page, `i18n/de.js`
- [x] **Isolation tests** for printers, filaments, settings (user B → 404)
- **Done when:** after login, printers and filaments can be created, edited and archived

### Phase 5 – Calculator + file import (approx. 60 min)
- [x] Calculator page with live calculation via `shared/calc.js`
- [x] Multiple filaments per job, extras rows
- [x] Breakdown as stacked bar (plain CSS/SVG, no chart library)
- [x] G-code parser (Prusa/Orca, Bambu, Cura) + `.gcode.3mf`
- [x] Parser tests with trimmed sample files in `test/fixtures/`
- **Done when:** drop a file → time and grams are filled in → price appears immediately

### Phase 6 – Jobs & quotes (approx. 45 min)
- [x] Save jobs with snapshot, list, filter, search, duplicate, recalculate
- [x] Optional customers
- [x] Quote print view, CSV export (semicolon, German number format, UTF-8 with BOM for Excel)
- [x] Isolation tests for jobs, customers, export
- **Done when:** a saved quote does **not** change after a filament price change

### Phase 7 – Polish (approx. 30 min)
- [x] Setup wizard on first login
- [x] Check mobile layout, empty states ("No printer yet – add one now")
- [x] Clear error messages in German (via i18n)
- [x] CLI `backup`, backup instructions in README
- **Done when:** a newly invited user gets to their first quote without help

### Phase 8 – Deployment (approx. 15 min, together with the owner)
- [x] Traefik is already running (checked 2026-12-20) – nothing to do
- [x] Create DNS A record `3dprint.13861688.xyz` → VPS IP
- [x] Deploy via Docker Manager "Compose from URL" (or SSH), set the environment variables from `.env.example`
- [x] Create admin, invite first user
- [x] Set up backup cron

### Phase 9 – Google sign-in (later)
- [ ] OpenID Connect with the `openid-client` library
- [ ] Show "Sign in with Google" button only if `GOOGLE_CLIENT_ID` is set
- [ ] **Still invite only:** Google sign-in works only if the Google email matches an existing account or an open invite. Otherwise show "No access – please request an invite"
- [ ] Link an existing account to Google in settings

### Phase 10 – Bambu Studio project import (issue #4)
Bambu Studio writes print time and filament usage only into the exported sliced file
(`.gcode.3mf`), not into a project saved with "Save project", even after slicing.
- [x] Project without slicing results: take over plates, number of objects and filament materials; ask for time and grams
- [x] Explain in the UI how to export the sliced file; correct the misleading error message
- [x] Parser tests with a fixture modelled on a real project file
- **Done when:** a saved Bambu Studio project can be imported and the user knows what is missing and how to get it

### Phase 11 – Filament catalog (issue #14)
- [x] Local copy of [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) (MIT, licence included), trimmed, updated with an npm script
- [x] Search by brand, material and color in the filament form and the setup wizard; fills name, brand, material, color, spool weight and density (the catalog has no prices)
- [x] Map catalog materials to the app's materials (PLA+ → PLA, PA6-CF → PA, unknown → other)
- [x] New column for the color value: color swatch in the list, better filament suggestion on import
- **Done when:** a filament of a well-known brand is added by choosing it and typing the price

### Phase 12 – Spool inventory (issue #3)
Stock is tracked **per spool** (decided by the owner on 2026-12-22): a filament has several spools.
- [x] Tables for spools and their movements (added, consumed by a job, corrected), with `user_id`; the remaining weight is the sum of the movements
- [x] Add spools, correct the remaining weight, mark a spool as empty; history per spool
- [x] Job status "done" deducts the consumption incl. material waste. The user picks the spools; suggestion: the opened spool first, the rest from the next one. Undoing "done" reverses the movements
- [x] Jobs that were done before this phase are not deducted
- [x] Remaining weight in the filament list, warning below a configurable limit, hint in the calculator when the stock is too low
- [x] Isolation tests for spools and movements (user B → 404)
- **Done when:** marking a job as done reduces the remaining weight of the chosen spools

## 12. Ideas for later (do not build now)

- Break-even for products (fixed costs per month, units per month)
- Read Prusa `.bgcode`
- Open registration (admin setting)
- Multiple currencies
- English UI (`i18n/en.js`)
- Share a quote with a customer via read-only link
- Shared "workshop" for several users (team data)
