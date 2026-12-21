// Database backups: a consistent copy via SQLite's online backup, one file per day.
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';

export const BACKUP_FILE = /^\d{4}-\d{2}-\d{2}\.sqlite$/;

/**
 * Copy the open database to `<dir>/YYYY-MM-DD.sqlite` (UTC date; a second backup on the same
 * day replaces the first) and delete all but the newest `keep` backups.
 * @param {import('better-sqlite3').Database} db
 * @returns {Promise<{ file: string, removed: string[] }>}
 */
export async function backupDatabase(db, dir, { keep = 14, now = new Date() } = {}) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error('keep must be a whole number ≥ 1');
  // backups contain password hashes: readable by the owner only
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.chmodSync(dir, 0o700);
  const file = path.join(dir, `${now.toISOString().slice(0, 10)}.sqlite`);
  // write to a temporary file first, so a failed backup never replaces a good one
  const temp = `${file}.tmp`;
  fs.rmSync(temp, { force: true });
  await db.backup(temp);
  // a single self-contained file: without WAL mode no -wal/-shm files appear next to it
  const copy = new Database(temp);
  copy.pragma('journal_mode = DELETE');
  copy.close();
  fs.chmodSync(temp, 0o600);
  fs.renameSync(temp, file);

  const backups = fs
    .readdirSync(dir)
    .filter((name) => BACKUP_FILE.test(name))
    .sort()
    .reverse();
  const removed = backups.slice(keep);
  for (const name of removed) fs.rmSync(path.join(dir, name));
  return { file, removed };
}
