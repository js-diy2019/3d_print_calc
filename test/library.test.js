import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { setupTestApp, createUser, loginAs } from './helpers.js';
import { PRINTER, FILAMENT } from './data.js';

let ctx;
let anna;
beforeEach(async () => {
  ctx = setupTestApp();
  await createUser(ctx.db, { email: 'anna@example.com' });
  anna = await loginAs(ctx.app, 'anna@example.com');
});
afterEach(() => ctx.db.close());

describe('printers', () => {
  it('requires a session', async () => {
    expect((await request(ctx.app).get('/api/printers')).status).toBe(401);
  });

  it('creates, reads, lists, updates and deletes a printer', async () => {
    const created = await anna.post('/api/printers', PRINTER);
    expect(created.status).toBe(201);
    expect(created.body.printer).toMatchObject({ ...PRINTER, archived: false });
    const id = created.body.printer.id;

    expect((await anna.get(`/api/printers/${id}`)).body.printer.name).toBe('Bambu Lab P1S');
    expect((await anna.get('/api/printers')).body.printers).toHaveLength(1);

    const updated = await anna.put(`/api/printers/${id}`, {
      ...PRINTER,
      name: 'P1S #2',
      avgPowerW: 120,
    });
    expect(updated.status).toBe(200);
    expect(updated.body.printer).toMatchObject({ name: 'P1S #2', avgPowerW: 120 });

    expect((await anna.delete(`/api/printers/${id}`)).status).toBe(204);
    expect((await anna.get(`/api/printers/${id}`)).status).toBe(404);
  });

  it('applies defaults for optional fields', async () => {
    const res = await anna.post('/api/printers', {
      name: 'Ender 3',
      purchasePriceCt: 20000,
      lifetimeHours: 3000,
      avgPowerW: 150,
    });
    expect(res.status).toBe(201);
    expect(res.body.printer).toMatchObject({
      upgradesCt: 0,
      maintenanceCtPerHour: 0,
      failureRate: 0,
      notes: null,
      isDefault: false,
      archived: false,
    });
  });

  it('archives a printer, which also removes the default flag', async () => {
    const { id } = (await anna.post('/api/printers', PRINTER)).body.printer;
    const res = await anna.put(`/api/printers/${id}`, { ...PRINTER, archived: true });
    expect(res.body.printer).toMatchObject({ archived: true, isDefault: false });
    // archived printers stay in the list (the UI shows them separately)
    expect((await anna.get('/api/printers')).body.printers[0].archived).toBe(true);
  });

  it('keeps only one default printer', async () => {
    const first = (await anna.post('/api/printers', PRINTER)).body.printer;
    const second = (await anna.post('/api/printers', { ...PRINTER, name: 'X1C' })).body.printer;
    expect(second.isDefault).toBe(true);
    expect((await anna.get(`/api/printers/${first.id}`)).body.printer.isDefault).toBe(false);
  });

  it('a printer used in a job cannot be deleted, only archived', async () => {
    const { id } = (await anna.post('/api/printers', PRINTER)).body.printer;
    const userId = (await anna.get('/api/auth/me')).body.user.id;
    ctx.db
      .prepare("INSERT INTO jobs (user_id, title, printer_id) VALUES (?, 'Job', ?)")
      .run(userId, id);
    const res = await anna.delete(`/api/printers/${id}`);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'in_use' });
    expect((await anna.put(`/api/printers/${id}`, { ...PRINTER, archived: true })).status).toBe(
      200,
    );
  });

  it('rejects invalid values with the field names', async () => {
    const res = await anna.post('/api/printers', {
      ...PRINTER,
      name: ' ',
      purchasePriceCt: 12.5,
      lifetimeHours: 0,
      failureRate: 1,
    });
    expect(res.status).toBe(400);
    expect(res.body.fields.map((f) => f.field).sort()).toEqual([
      'failureRate',
      'lifetimeHours',
      'name',
      'purchasePriceCt',
    ]);
  });

  it('unknown or malformed ids → 404', async () => {
    for (const id of ['999', 'abc', '-1', '1.5']) {
      expect((await anna.get(`/api/printers/${id}`)).status).toBe(404);
      expect((await anna.put(`/api/printers/${id}`, PRINTER)).status).toBe(404);
      expect((await anna.delete(`/api/printers/${id}`)).status).toBe(404);
    }
  });
});

describe('filaments', () => {
  it('creates, reads, lists, updates and deletes a filament', async () => {
    const created = await anna.post('/api/filaments', FILAMENT);
    expect(created.status).toBe(201);
    expect(created.body.filament).toMatchObject({ ...FILAMENT, notes: null, archived: false });
    const id = created.body.filament.id;

    expect((await anna.get('/api/filaments')).body.filaments).toHaveLength(1);
    const updated = await anna.put(`/api/filaments/${id}`, { ...FILAMENT, spoolPriceCt: 2499 });
    expect(updated.body.filament.spoolPriceCt).toBe(2499);

    expect((await anna.delete(`/api/filaments/${id}`)).status).toBe(204);
    expect((await anna.get(`/api/filaments/${id}`)).status).toBe(404);
  });

  it('archives a filament', async () => {
    const { id } = (await anna.post('/api/filaments', FILAMENT)).body.filament;
    const res = await anna.put(`/api/filaments/${id}`, { ...FILAMENT, archived: true });
    expect(res.body.filament.archived).toBe(true);
  });

  it('empty optional texts become null, density is optional', async () => {
    const res = await anna.post('/api/filaments', {
      ...FILAMENT,
      brand: '  ',
      color: '',
      densityGCm3: null,
    });
    expect(res.body.filament).toMatchObject({ brand: null, color: null, densityGCm3: null });
  });

  it('stores the color value in upper case and rejects anything else', async () => {
    const lower = await anna.post('/api/filaments', { ...FILAMENT, colorHex: '#c12e1f' });
    expect(lower.body.filament.colorHex).toBe('#C12E1F');
    const none = await anna.post('/api/filaments', { ...FILAMENT, colorHex: undefined });
    expect(none.body.filament.colorHex).toBeNull();
    const { id } = lower.body.filament;
    const cleared = await anna.put(`/api/filaments/${id}`, { ...FILAMENT, colorHex: null });
    expect(cleared.body.filament.colorHex).toBeNull();
    for (const colorHex of ['red', '#FFF', 'C12E1F', '#C12E1F00']) {
      const res = await anna.post('/api/filaments', { ...FILAMENT, colorHex });
      expect(res.status, colorHex).toBe(400);
      expect(res.body.fields[0].field).toBe('colorHex');
    }
  });

  it('a filament used in a job cannot be deleted', async () => {
    const { id } = (await anna.post('/api/filaments', FILAMENT)).body.filament;
    const userId = (await anna.get('/api/auth/me')).body.user.id;
    const jobId = ctx.db
      .prepare("INSERT INTO jobs (user_id, title) VALUES (?, 'Job')")
      .run(userId).lastInsertRowid;
    ctx.db
      .prepare('INSERT INTO job_filaments (job_id, filament_id, grams_per_plate) VALUES (?, ?, 10)')
      .run(jobId, id);
    expect((await anna.delete(`/api/filaments/${id}`)).status).toBe(409);
  });

  it('rejects an unknown material and a zero spool weight', async () => {
    const res = await anna.post('/api/filaments', {
      ...FILAMENT,
      material: 'WOOD',
      spoolWeightG: 0,
    });
    expect(res.status).toBe(400);
    expect(res.body.fields.map((f) => f.field).sort()).toEqual(['material', 'spoolWeightG']);
  });
});

describe('settings', () => {
  const SETTINGS = {
    electricityCtPerKwh: 32.47,
    laborCtPerHour: 2500,
    vatRate: 0.19,
    smallBusiness: true,
    defaultMarkup: 0.3,
    defaultMarketplaceFee: 0.065,
    defaultPackagingCt: 120,
    minPriceCt: 500,
    rounding: 'x.90',
    materialWaste: 0.05,
    lowStockG: 150,
    companyName: 'Druckwerkstatt',
    companyAddress: 'Musterstraße 1\n12345 Musterstadt',
    quoteFooter: 'Gemäß § 19 UStG wird keine Umsatzsteuer berechnet.',
  };

  it('returns the default settings of a new user', async () => {
    const res = await anna.get('/api/settings');
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject({
      currency: 'EUR',
      electricityCtPerKwh: 35,
      vatRate: 0.19,
      smallBusiness: false,
      rounding: 'none',
    });
  });

  it('saves all settings', async () => {
    const res = await anna.put('/api/settings', SETTINGS);
    expect(res.status).toBe(200);
    expect(res.body.settings).toMatchObject(SETTINGS);
    expect((await anna.get('/api/settings')).body.settings).toMatchObject(SETTINGS);
  });

  it('rejects invalid settings', async () => {
    const res = await anna.put('/api/settings', { ...SETTINGS, rounding: 'x.95', vatRate: 1 });
    expect(res.status).toBe(400);
    expect(res.body.fields.map((f) => f.field).sort()).toEqual(['rounding', 'vatRate']);
  });

  it('requires a session', async () => {
    expect((await request(ctx.app).get('/api/settings')).status).toBe(401);
  });
});
