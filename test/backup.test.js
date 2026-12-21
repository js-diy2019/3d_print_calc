import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import Database from 'better-sqlite3';
import { openDb, migrate } from '../server/db/index.js';
import { backupDatabase } from '../server/db/backup.js';

let tmp;
let db;
beforeEach(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'printcalc-backup-'));
  db = openDb(path.join(tmp, 'app.sqlite'));
  migrate(db);
  db.prepare(
    "INSERT INTO users (email, display_name, role) VALUES ('a@example.com', 'A', 'user')",
  ).run();
});
afterEach(() => {
  db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

const day = (n) => new Date(Date.UTC(2026, 0, n, 3, 0));

describe('backupDatabase', () => {
  it('writes a readable copy named by date', async () => {
    const dir = path.join(tmp, 'backups');
    const { file, removed } = await backupDatabase(db, dir, { now: day(5) });
    expect(file).toBe(path.join(dir, '2026-01-05.sqlite'));
    expect(removed).toEqual([]);
    const copy = new Database(file, { readonly: true });
    expect(copy.prepare('SELECT email FROM users').all()).toEqual([{ email: 'a@example.com' }]);
    copy.close();
    expect(fs.readdirSync(dir)).toEqual(['2026-01-05.sqlite']);
    // owner only: backups contain password hashes
    expect(fs.statSync(dir).mode & 0o777).toBe(0o700);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('keeps only the newest backups and ignores other files', async () => {
    const dir = path.join(tmp, 'backups');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'keep me');
    for (let n = 1; n <= 5; n++) await backupDatabase(db, dir, { now: day(n), keep: 3 });
    expect(fs.readdirSync(dir).sort()).toEqual([
      '2026-01-03.sqlite',
      '2026-01-04.sqlite',
      '2026-01-05.sqlite',
      'notes.txt',
    ]);
  });

  it('replaces a backup from the same day', async () => {
    const dir = path.join(tmp, 'backups');
    await backupDatabase(db, dir, { now: day(1) });
    db.prepare(
      "INSERT INTO users (email, display_name, role) VALUES ('b@example.com', 'B', 'user')",
    ).run();
    await backupDatabase(db, dir, { now: day(1) });
    const copy = new Database(path.join(dir, '2026-01-01.sqlite'), { readonly: true });
    expect(copy.prepare('SELECT COUNT(*) AS n FROM users').get().n).toBe(2);
    copy.close();
  });

  it('rejects an invalid keep count', async () => {
    await expect(backupDatabase(db, tmp, { keep: 0 })).rejects.toThrow();
  });
});

describe('cli backup', () => {
  const cli = (args, env) =>
    execFileSync(process.execPath, ['server/cli.js', 'backup', ...args], {
      env: { ...process.env, NODE_ENV: 'development', ...env },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

  it('backs up the configured database into "backups" next to it', () => {
    const out = cli([], { DATABASE_PATH: path.join(tmp, 'app.sqlite') });
    expect(out).toMatch(/Backup written: .*backups.\d{4}-\d{2}-\d{2}\.sqlite/);
    expect(fs.readdirSync(path.join(tmp, 'backups'))).toHaveLength(1);
  });

  it('fails without a database and for a bad --keep', () => {
    expect(() => cli([], { DATABASE_PATH: path.join(tmp, 'missing.sqlite') })).toThrow(
      /No database/,
    );
    expect(() => cli(['--keep', 'x'], { DATABASE_PATH: path.join(tmp, 'app.sqlite') })).toThrow(
      /--keep/,
    );
    expect(fs.existsSync(path.join(tmp, 'missing.sqlite'))).toBe(false);
  });
});
