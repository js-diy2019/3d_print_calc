// Hard rule 1: user B can neither read, update nor delete user A's data (always 404).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupTestApp, createUser, loginAs } from './helpers.js';
import { PRINTER, FILAMENT, CUSTOMER, jobBody } from './data.js';

let ctx;
let userA;
let userB;
beforeEach(async () => {
  ctx = setupTestApp();
  await createUser(ctx.db, { email: 'a@example.com' });
  await createUser(ctx.db, { email: 'b@example.com' });
  userA = await loginAs(ctx.app, 'a@example.com');
  userB = await loginAs(ctx.app, 'b@example.com');
});
afterEach(() => ctx.db.close());

const RESOURCES = [
  { name: 'printers', path: '/api/printers', key: 'printer', body: PRINTER },
  { name: 'filaments', path: '/api/filaments', key: 'filament', body: FILAMENT },
  { name: 'customers', path: '/api/customers', key: 'customer', body: CUSTOMER },
];

describe.each(RESOURCES)('isolation: $name', ({ path, key, body }) => {
  let id;
  beforeEach(async () => {
    id = (await userA.post(path, body)).body[key].id;
  });

  it("user B does not see user A's entries in the list", async () => {
    const res = await userB.get(path);
    expect(res.status).toBe(200);
    expect(Object.values(res.body)[0]).toEqual([]);
  });

  it("user B cannot read user A's entry → 404", async () => {
    const res = await userB.get(`${path}/${id}`);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not_found' });
  });

  it("user B cannot update user A's entry → 404", async () => {
    const res = await userB.put(`${path}/${id}`, { ...body, name: 'stolen' });
    expect(res.status).toBe(404);
    expect((await userA.get(`${path}/${id}`)).body[key].name).toBe(body.name);
  });

  it("user B cannot delete user A's entry → 404", async () => {
    expect((await userB.delete(`${path}/${id}`)).status).toBe(404);
    expect((await userA.get(`${path}/${id}`)).status).toBe(200);
  });

  it('the answer is the same as for an id that does not exist', async () => {
    const foreign = await userB.get(`${path}/${id}`);
    const missing = await userB.get(`${path}/999999`);
    expect(foreign.status).toBe(missing.status);
    expect(foreign.body).toEqual(missing.body);
  });
});

describe('isolation: default printer', () => {
  it("setting a default printer does not touch another user's default", async () => {
    const a = (await userA.post('/api/printers', PRINTER)).body.printer;
    await userB.post('/api/printers', PRINTER);
    expect((await userA.get(`/api/printers/${a.id}`)).body.printer.isDefault).toBe(true);
  });
});

describe('isolation: settings', () => {
  it("user B's settings change does not affect user A", async () => {
    const before = (await userA.get('/api/settings')).body.settings;
    const res = await userB.put('/api/settings', {
      ...before,
      electricityCtPerKwh: 99,
      companyName: 'B GmbH',
    });
    expect(res.status).toBe(200);
    const after = (await userA.get('/api/settings')).body.settings;
    expect(after.electricityCtPerKwh).toBe(35);
    expect(after.companyName).toBeNull();
  });

  it('each user reads only their own settings', async () => {
    const settingsA = (await userA.get('/api/settings')).body.settings;
    await userA.put('/api/settings', { ...settingsA, companyName: 'A Werkstatt' });
    expect((await userB.get('/api/settings')).body.settings.companyName).toBeNull();
    expect((await userA.get('/api/settings')).body.settings.companyName).toBe('A Werkstatt');
  });
});

describe('isolation: jobs', () => {
  let jobA;
  let printerA;
  let filamentA;
  let customerA;
  let printerB;
  let filamentB;
  beforeEach(async () => {
    printerA = (await userA.post('/api/printers', PRINTER)).body.printer;
    filamentA = (await userA.post('/api/filaments', FILAMENT)).body.filament;
    customerA = (await userA.post('/api/customers', CUSTOMER)).body.customer;
    printerB = (await userB.post('/api/printers', PRINTER)).body.printer;
    filamentB = (await userB.post('/api/filaments', FILAMENT)).body.filament;
    jobA = (
      await userA.post(
        '/api/jobs',
        jobBody(printerA.id, [filamentA.id], { title: 'Geheim', customerId: customerA.id }),
      )
    ).body.job;
  });

  it("user B does not see user A's jobs in the list or the export", async () => {
    expect((await userB.get('/api/jobs')).body.jobs).toEqual([]);
    expect((await userB.get('/api/jobs?q=Geheim')).body.jobs).toEqual([]);
    const csv = await userB.get('/api/jobs/export.csv');
    expect(csv.status).toBe(200);
    expect(csv.text).not.toContain('Geheim');
    expect(csv.text.trimEnd().split('\r\n')).toHaveLength(1);
    expect((await userA.get('/api/jobs/export.csv')).text).toContain('Geheim');
  });

  it("user B cannot read, update or delete user A's job → 404", async () => {
    const path = `/api/jobs/${jobA.id}`;
    expect((await userB.get(path)).status).toBe(404);
    const update = await userB.put(path, jobBody(printerB.id, [filamentB.id], { title: 'stolen' }));
    expect(update.status).toBe(404);
    expect((await userB.delete(path)).status).toBe(404);
    expect((await userB.post(`${path}/duplicate`)).status).toBe(404);
    expect((await userB.post(`${path}/recalculate`)).status).toBe(404);
    const job = (await userA.get(path)).body.job;
    expect(job.title).toBe('Geheim');
    expect(job.result).toEqual(jobA.result);
    expect((await userB.get('/api/jobs')).body.jobs).toEqual([]);
  });

  it('the answer is the same as for a job that does not exist', async () => {
    const foreign = await userB.get(`/api/jobs/${jobA.id}`);
    const missing = await userB.get('/api/jobs/999999');
    expect(foreign.status).toBe(missing.status);
    expect(foreign.body).toEqual(missing.body);
  });

  it("user B cannot use user A's printer, filament or customer", async () => {
    const cases = [
      [jobBody(printerA.id, [filamentB.id]), 'printerId', true],
      [jobBody(printerB.id, [filamentA.id]), 'filaments.0.filamentId', true],
      // POST /api/calc has no customer
      [jobBody(printerB.id, [filamentB.id], { customerId: customerA.id }), 'customerId', false],
    ];
    for (const [body, field, alsoCalc] of cases) {
      const paths = alsoCalc ? ['/api/jobs', '/api/calc'] : ['/api/jobs'];
      for (const path of paths) {
        const res = await userB.post(path, body);
        expect(res.status).toBe(400);
        expect(res.body.fields).toEqual([{ field, code: 'not_found' }]);
      }
    }
    expect((await userB.get('/api/jobs')).body.jobs).toEqual([]);
  });

  it("user B's price changes do not touch user A's job", async () => {
    await userB.put(`/api/filaments/${filamentB.id}`, { ...FILAMENT, spoolPriceCt: 9999 });
    expect((await userA.get(`/api/jobs/${jobA.id}`)).body.job.pricesChanged).toBe(false);
  });

  it("deleting user B's customer with the same id range leaves user A's job linked", async () => {
    const customerB = (await userB.post('/api/customers', CUSTOMER)).body.customer;
    await userB.delete(`/api/customers/${customerB.id}`);
    expect((await userA.get(`/api/jobs/${jobA.id}`)).body.job.customerId).toBe(customerA.id);
  });
});

describe('isolation: spools and movements', () => {
  let filamentA;
  let spoolA;
  beforeEach(async () => {
    filamentA = (await userA.post('/api/filaments', FILAMENT)).body.filament;
    spoolA = (
      await userA.post('/api/spools', { filamentId: filamentA.id, weightG: 1000, label: 'A' })
    ).body.spool;
  });

  const stateOfA = async () => ({
    spool: (await userA.get(`/api/spools/${spoolA.id}`)).body.spool,
    movements: (await userA.get(`/api/spools/${spoolA.id}/movements`)).body.movements,
  });

  it("user B does not see user A's spools in the list", async () => {
    expect((await userB.get('/api/spools')).body.spools).toEqual([]);
    const filtered = await userB.get(`/api/spools?filamentId=${filamentA.id}`);
    expect(filtered.body.spools).toEqual([]);
  });

  it("user B can neither read, update nor delete user A's spool → 404", async () => {
    const before = await stateOfA();
    expect(before.movements).toHaveLength(1);
    const path = `/api/spools/${spoolA.id}`;
    const answers = [
      await userB.get(path),
      await userB.put(path, { label: 'stolen', opened: true }),
      await userB.delete(path),
      await userB.get(`${path}/movements`),
      await userB.post(`${path}/correct`, { remainingG: 1 }),
      await userB.post(`${path}/empty`),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ error: 'not_found' });
    }
    expect((await userB.get('/api/spools/999999')).body).toEqual(answers[0].body);
    expect(await stateOfA()).toEqual(before);
  });

  it("user B cannot add a spool to user A's filament", async () => {
    const res = await userB.post('/api/spools', { filamentId: filamentA.id, weightG: 500 });
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual([{ field: 'filamentId', code: 'not_found' }]);
    const stock = (await userA.get(`/api/filaments/${filamentA.id}`)).body.filament.stockG;
    expect(stock).toBe(1000);
  });

  it("user B's jobs never take filament from user A's spools", async () => {
    const before = await stateOfA();
    const printerB = (await userB.post('/api/printers', PRINTER)).body.printer;
    const filamentB = (await userB.post('/api/filaments', FILAMENT)).body.filament;
    const body = jobBody(printerB.id, [filamentB.id], { status: 'done' });
    const chosen = await userB.post('/api/jobs', { ...body, spoolIds: [spoolA.id] });
    expect(chosen.status).toBe(400);
    expect(chosen.body.fields).toEqual([{ field: 'spoolIds.0', code: 'not_found' }]);
    expect((await userB.get('/api/jobs')).body.jobs).toEqual([]);
    const suggested = await userB.post('/api/jobs', body);
    expect(suggested.status).toBe(201);
    expect(suggested.body.job.stock.consumed).toEqual([]);
    expect(await stateOfA()).toEqual(before);
  });
});
