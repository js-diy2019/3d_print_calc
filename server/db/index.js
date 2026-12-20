import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const MIGRATIONS_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

/**
 * Open the SQLite database with the settings the app relies on.
 * Pass ':memory:' for an in-memory database (tests).
 */
export function openDb(file) {
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  }
  const db = new Database(file);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}

/**
 * Apply all pending migrations from `dir` in file name order.
 * Each migration runs in its own transaction and is recorded in `schema_migrations`.
 * Returns the names of the migrations applied in this call.
 */
export function migrate(db, dir = MIGRATIONS_DIR) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      name       TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
    )
  `);

  const applied = new Set(db.prepare('SELECT name FROM schema_migrations').pluck().all());
  const files = fs
    .readdirSync(dir)
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();

  const record = db.prepare('INSERT INTO schema_migrations (name) VALUES (?)');
  const done = [];

  for (const name of files) {
    if (applied.has(name)) continue;
    const sql = fs.readFileSync(path.join(dir, name), 'utf8');
    db.transaction(() => {
      db.exec(sql);
      record.run(name);
    })();
    done.push(name);
  }

  const violations = db.pragma('foreign_key_check');
  if (violations.length > 0) {
    throw new Error(`Foreign key violations after migration: ${JSON.stringify(violations)}`);
  }
  return done;
}
