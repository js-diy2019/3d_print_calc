import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it, expect, afterEach } from 'vitest';
import { openDb, migrate } from '../server/db/index.js';

const TABLES = [
  'auth_identities',
  'customers',
  'filaments',
  'invites',
  'job_extras',
  'job_filaments',
  'jobs',
  'printers',
  'sessions',
  'settings',
  'spool_movements',
  'spools',
  'users',
];

let db;
afterEach(() => db?.close());

function freshDb() {
  db = openDb(':memory:');
  migrate(db);
  return db;
}

function addUser(email) {
  return db.prepare("INSERT INTO users (email, display_name) VALUES (?, 'x')").run(email)
    .lastInsertRowid;
}

describe('database', () => {
  it('creates all tables from the plan', () => {
    freshDb();
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .pluck()
      .all();
    expect(tables.sort()).toEqual([...TABLES, 'schema_migrations'].sort());
  });

  it('enables foreign keys', () => {
    freshDb();
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
  });

  it('is idempotent: a second run applies nothing', () => {
    freshDb();
    expect(migrate(db)).toEqual([]);
  });

  it('applies migrations in order and records them', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-'));
    fs.writeFileSync(path.join(dir, '002_second.sql'), 'INSERT INTO t (v) VALUES (2);');
    fs.writeFileSync(path.join(dir, '001_first.sql'), 'CREATE TABLE t (v INTEGER);');
    fs.writeFileSync(path.join(dir, 'README.txt'), 'ignored');
    db = openDb(':memory:');
    expect(migrate(db, dir)).toEqual(['001_first.sql', '002_second.sql']);
    expect(db.prepare('SELECT v FROM t').pluck().all()).toEqual([2]);
    fs.rmSync(dir, { recursive: true });
  });

  it('rolls back a failing migration completely', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'migrations-'));
    fs.writeFileSync(path.join(dir, '001_bad.sql'), 'CREATE TABLE t (v INTEGER); SYNTAX ERROR;');
    db = openDb(':memory:');
    expect(() => migrate(db, dir)).toThrow();
    const t = db.prepare("SELECT name FROM sqlite_master WHERE name = 't'").get();
    expect(t).toBeUndefined();
    expect(db.prepare('SELECT COUNT(*) FROM schema_migrations').pluck().get()).toBe(0);
    fs.rmSync(dir, { recursive: true });
  });

  it("a job cannot reference another user's printer", () => {
    freshDb();
    const a = addUser('a@example.com');
    const b = addUser('b@example.com');
    const printerA = db
      .prepare("INSERT INTO printers (user_id, name, lifetime_hours) VALUES (?, 'P1S', 5000)")
      .run(a).lastInsertRowid;
    const insertJob = db.prepare(
      "INSERT INTO jobs (user_id, title, printer_id) VALUES (?, 'job', ?)",
    );
    expect(() => insertJob.run(a, printerA)).not.toThrow();
    expect(() => insertJob.run(b, printerA)).toThrow(/FOREIGN KEY/);
  });

  it("a spool cannot belong to another user's filament, nor a movement to another user's spool", () => {
    freshDb();
    const a = addUser('a@example.com');
    const b = addUser('b@example.com');
    const filamentA = db
      .prepare("INSERT INTO filaments (user_id, name, spool_price_ct) VALUES (?, 'PLA', 2000)")
      .run(a).lastInsertRowid;
    const insertSpool = db.prepare(
      'INSERT INTO spools (user_id, filament_id, number) VALUES (?, ?, 1)',
    );
    expect(() => insertSpool.run(b, filamentA)).toThrow(/FOREIGN KEY/);
    const spoolA = insertSpool.run(a, filamentA).lastInsertRowid;
    const insertMovement = db.prepare(
      "INSERT INTO spool_movements (user_id, spool_id, kind, grams) VALUES (?, ?, 'added', 1)",
    );
    expect(() => insertMovement.run(b, spoolA)).toThrow(/FOREIGN KEY/);
  });

  it('stores the electricity price with fractional cents', () => {
    freshDb();
    const a = addUser('a@example.com');
    db.prepare('INSERT INTO settings (user_id, electricity_ct_per_kwh) VALUES (?, ?)').run(
      a,
      32.47,
    );
    const value = db
      .prepare('SELECT electricity_ct_per_kwh FROM settings WHERE user_id = ?')
      .pluck()
      .get(a);
    expect(value).toBe(32.47);
  });

  it('stores the maintenance rate with fractional cents', () => {
    freshDb();
    const a = addUser('a@example.com');
    const id = db
      .prepare(
        "INSERT INTO printers (user_id, name, lifetime_hours, maintenance_ct_per_hour) VALUES (?, 'P1S', 5000, 0.5)",
      )
      .run(a).lastInsertRowid;
    const value = db
      .prepare('SELECT maintenance_ct_per_hour FROM printers WHERE id = ?')
      .pluck()
      .get(id);
    expect(value).toBe(0.5);
  });

  it('deleting a user removes all their data', () => {
    freshDb();
    const a = addUser('a@example.com');
    const printer = db
      .prepare("INSERT INTO printers (user_id, name, lifetime_hours) VALUES (?, 'P1S', 5000)")
      .run(a).lastInsertRowid;
    const filament = db
      .prepare("INSERT INTO filaments (user_id, name, spool_price_ct) VALUES (?, 'PLA', 2000)")
      .run(a).lastInsertRowid;
    const job = db
      .prepare("INSERT INTO jobs (user_id, title, printer_id) VALUES (?, 'job', ?)")
      .run(a, printer).lastInsertRowid;
    db.prepare(
      'INSERT INTO job_filaments (job_id, filament_id, grams_per_plate) VALUES (?, ?, 12.5)',
    ).run(job, filament);
    db.prepare('INSERT INTO settings (user_id) VALUES (?)').run(a);
    const spool = db
      .prepare('INSERT INTO spools (user_id, filament_id, number) VALUES (?, ?, 1)')
      .run(a, filament).lastInsertRowid;
    db.prepare(
      "INSERT INTO spool_movements (user_id, spool_id, job_id, kind, grams) VALUES (?, ?, ?, 'consumed', -5)",
    ).run(a, spool, job);

    db.prepare('DELETE FROM users WHERE id = ?').run(a);

    for (const table of [
      'settings',
      'printers',
      'filaments',
      'jobs',
      'job_filaments',
      'spools',
      'spool_movements',
    ]) {
      expect(db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get(), table).toBe(0);
    }
  });
});
