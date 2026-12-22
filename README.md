# 3d_print_calc

Web app for calculating the cost of 3D printing jobs: saved printers and filaments, several
filaments per job, quantities vs. parts per plate, markup, fees, VAT / German small business rule,
saved jobs and quotes. Multiple users (invite only), each user sees only their own data.

The full plan is in [`docs/PLAN.md`](docs/PLAN.md).

**Stack:** Node.js 22, Express 5, SQLite (`better-sqlite3`), plain HTML/CSS/JS modules (no build
step), Vitest, ESLint + Prettier. Runs as one Docker container behind Traefik.

## Run locally (Node.js)

Requires Node.js 22.

```bash
npm install
```

```bash
npm run dev
```

The app runs on <http://localhost:3000>, the database is created in `data/app.sqlite` and
migrations run automatically on start. Configuration comes from environment variables, see
[`.env.example`](.env.example).

| Command           | Purpose                                 |
| ----------------- | --------------------------------------- |
| `npm run dev`     | start with auto-restart on file changes |
| `npm start`       | start without watch mode                |
| `npm test`        | run all tests (Vitest)                  |
| `npm run lint`    | ESLint + Prettier check                 |
| `npm run format`  | format all files with Prettier          |
| `npm run catalog` | update the filament catalog             |

## Run locally (Docker)

The production compose file publishes no ports (Traefik reaches the container directly).
For local testing, add `compose.dev.yml`, which publishes port 3000:

```bash
cp .env.example .env
```

```bash
docker compose -f docker-compose.yml -f compose.dev.yml up --build
```

Then open <http://localhost:3000/healthz> → `{"ok":true}`.

## Configuration

| Variable        | Default                       | Description                                     |
| --------------- | ----------------------------- | ----------------------------------------------- |
| `APP_HOST`      | `3dprint.13861688.xyz`        | host name for the Traefik router rule           |
| `APP_URL`       | `http://localhost:3000` (dev) | public URL, **required in production**          |
| `SESSION_DAYS`  | `30`                          | session lifetime in days                        |
| `PORT`          | `3000`                        | port inside the container                       |
| `DATABASE_PATH` | `data/app.sqlite`             | SQLite file (in Docker: `/app/data/app.sqlite`) |
| `APP_VERSION`   | `latest`                      | image tag that `docker compose` pulls from GHCR |

No secrets belong in the repository; put them into `.env` on the server.

## Docker image (GitHub Actions → GHCR)

The workflow [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml) runs lint
and tests, then builds the image for `linux/amd64`:

- push to `main` → `ghcr.io/js-diy2019/3d_print_calc:latest`
- tag `v*` (e.g. `v0.1.0`) → `ghcr.io/js-diy2019/3d_print_calc:v0.1.0`
- pull requests → image is built but not pushed

**One-time step after the first publish:** make the package public so the VPS can pull it without
logging in: GitHub → your profile → _Packages_ → `3d_print_calc` → _Package settings_ →
_Change visibility_ → _Public_. (GitHub offers no API for this, so the workflow can't do it.)

## Deploy on the VPS

Traefik already runs on the VPS (host network mode, cert resolver `letsencrypt`). The app only
carries Traefik labels and publishes no ports.

1. Create a DNS A record for `APP_HOST` pointing to the VPS.
2. Create the compose project in `/docker/printcalc` with `docker-compose.yml` and a `.env` based on
   `.env.example` (or use Hostinger Docker Manager → "Compose from URL").
3. Start it:

   ```bash
   cd /docker/printcalc && docker compose pull && docker compose up -d
   ```

4. Check: `docker compose ps` shows `healthy`, and `https://<APP_HOST>/healthz` returns
   `{"ok":true}`.

**Update:** in Hostinger Docker Manager use "Update" / redeploy, or via SSH:

```bash
cd /docker/printcalc && docker compose pull && docker compose up -d
```

Fallback without GHCR (build on the server):

```bash
git pull && docker compose up -d --build
```

The SQLite database lives in the named volume `data` (`/app/data` in the container).

## Backup

`node server/cli.js backup` writes a consistent copy of the database (SQLite online backup, safe
while the app is running) to `backups/YYYY-MM-DD.sqlite` next to the database file and keeps the
newest 14 backups. Options: `--dir <folder>` and `--keep <count>`. A second backup on the same day
replaces that day's file.

Run it daily via cron on the VPS (as root, `crontab -e`):

```
30 3 * * * cd /docker/printcalc && docker compose exec -T app node server/cli.js backup >> /var/log/printcalc-backup.log 2>&1
```

The backups are inside the `data` volume, so they don't protect against losing the server. Copy
them somewhere else from time to time, e.g.:

```bash
cd /docker/printcalc && docker compose cp app:/app/data/backups ./backups
```

**Restore** (replace the date with the backup you want):

```bash
cd /docker/printcalc && docker compose stop app
```

```bash
docker compose run --rm --no-deps --entrypoint sh app -c 'cp /app/data/backups/2026-12-20.sqlite /app/data/app.sqlite && rm -f /app/data/app.sqlite-wal /app/data/app.sqlite-shm'
```

```bash
docker compose up -d
```

## Accounts

There is no public sign-up: new accounts are created only through invite links.

**First login:** a short setup wizard asks for the electricity price, hourly rate and markup,
the first printer and the first filament (with suggested values), then explains the way to the
first quote. It appears whenever an account has no printer yet.

**First admin:** create it on the server with the CLI. It asks for the password twice (hidden
input, at least 10 characters):

```bash
cd /docker/printcalc && docker compose exec app node server/cli.js create-admin you@example.com --name "Your Name"
```

Without an interactive terminal, pipe the password in (`-T` disables the TTY):

```bash
echo 'your password' | docker compose exec -T app node server/cli.js create-admin you@example.com
```

**Invite users:** as admin, create an invite (optionally bound to an email address). The link is
shown only once and is valid for 7 days and for one account. Admins can revoke open invites and
deactivate or reactivate users; deactivating ends all of that user's sessions.

**Security:** passwords are hashed with argon2id. Session cookies are `HttpOnly`, `SameSite=Lax`
and `Secure` (when `APP_URL` is https). Session and invite tokens are stored only as SHA-256
hashes. Login and invite acceptance are limited to 10 attempts per 15 minutes per IP.

## Project layout

```
server/        Express app (app.js builds it, index.js starts it), config, db + migrations
shared/        calculation logic, imported by backend and frontend
public/        frontend without build step: js/app.js (hash router), js/views/*, js/forms.js,
               js/format.js (German numbers), all UI strings in js/i18n/de.js,
               js/import/* (G-code and 3MF readers, run in the browser), vendor/ (fflate,
               filament catalog)
scripts/       vendor.js copies browser libraries from node_modules to public/vendor,
               catalog.js updates the filament catalog
test/          Vitest tests, sample slicer files in test/fixtures/
```

## Jobs and quotes

A calculation can be saved as a job (with an optional customer and a status: draft, quote,
order, done, cancelled). When a job is saved, the printer, filament and settings prices it uses are
frozen in a snapshot, so later price changes don't change an old quote. The job page shows when
prices have changed since; "Mit aktuellen Preisen neu berechnen" updates the snapshot on purpose.
Editing a job keeps the frozen prices; a printer or filament newly added to the job is priced at
its current value. A duplicate is a new draft with current prices.

The quote page is a print view: use the browser's print dialog to save it as a PDF. Company name,
address and footer come from the settings. The job list can be exported as CSV for Excel
(semicolon, decimal comma, UTF-8 with BOM), filtered like the list.

## Filament catalog

A new filament can be picked from a catalog (search by brand, material and color, German color names
work too). It fills everything but the price, which the catalog doesn't have. The data is a trimmed
copy of [SpoolmanDB](https://github.com/Donkie/SpoolmanDB) (MIT, see
[`public/vendor/filament-catalog.LICENSE`](public/vendor/filament-catalog.LICENSE)) with the
1.75 mm filaments only. To update it, run `npm run catalog` (needs git) and commit the changed file.

The color value of a filament is shown in the list. When a Bambu/Orca 3MF file is imported, the
calculator suggests the filament with the same material and the most similar color.

## Spool inventory

Stock is tracked per spool. _Filamente → Spulen_ adds spools, corrects the remaining weight, marks
a spool as empty and shows its history. The remaining weight is the sum of the spool's movements.
A filament without spools is not tracked, so the inventory is optional.

- **Setting a job to "Erledigt"** on the job page asks which spools it was printed from and deducts
  the consumption incl. material waste, from top to bottom. The suggestion takes opened spools
  first and the rest from the next one. When the status is set in the calculator form instead, the
  suggestion is used; the spools can be changed on the job page afterwards.
- A spool never goes below zero: what the chosen spools don't cover is shown, but not deducted.
- **Undoing "Erledigt"** reverses the deduction. Editing the amounts of a finished job adjusts it.
  Deleting a finished job keeps it, because the filament is gone.
- Jobs that were done before the inventory existed are not deducted.
- The filament list warns when the stock is below the limit from the settings (default 200 g), the
  calculator when the stock doesn't cover the print.

## Slicer file import

The calculator reads print time and filament usage from a slicer file dropped onto the page. The
file is read in the browser and never uploaded. Supported:

- G-code (`.gcode`) from PrusaSlicer, OrcaSlicer, Bambu Studio and Cura (Marlin and Griffin
  flavor). Large files are read only at the start and end, where the slicers write the summary.
- Exported sliced files (`.gcode.3mf`) from Bambu Studio and OrcaSlicer, with a choice of plate
  when there are several.
- Bambu Studio projects saved with "Save project" (`.3mf`): these contain no print time and no
  filament usage, even after slicing. Only the number of objects and the filament materials are
  taken over; time and grams are typed in by hand. Export the sliced file to get everything.

Binary G-code (`.bgcode`) is not supported; export plain G-code instead. Cura reports filament
length or volume only, so grams are computed with the chosen filament's density.

## License

GPL-3.0, see [LICENSE](LICENSE).
