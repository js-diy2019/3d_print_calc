import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupTestApp, createUser, loginAs, client } from './helpers.js';
import { PRINTER, FILAMENT, CUSTOMER, jobBody } from './data.js';
import { calculateJob } from '../shared/calc.js';

let ctx;
let user;
let printer;
let pla;
let petg;
beforeEach(async () => {
  ctx = setupTestApp();
  await createUser(ctx.db, { email: 'a@example.com' });
  user = await loginAs(ctx.app, 'a@example.com');
  printer = (await user.post('/api/printers', PRINTER)).body.printer;
  pla = (await user.post('/api/filaments', FILAMENT)).body.filament;
  petg = (
    await user.post('/api/filaments', {
      ...FILAMENT,
      name: 'PETG',
      material: 'PETG',
      spoolPriceCt: 2499,
    })
  ).body.filament;
});
afterEach(() => ctx.db.close());

async function createJob(overrides = {}, filaments = [pla.id]) {
  const res = await user.post('/api/jobs', jobBody(printer.id, filaments, overrides));
  expect(res.status).toBe(201);
  return res.body.job;
}

describe('jobs: create and read', () => {
  it('calculates on the server and stores a snapshot of the prices', async () => {
    const job = await createJob({ result: { grossCt: 1 } });
    expect(job).toMatchObject({
      title: 'Halterung',
      status: 'draft',
      customer: null,
      quantity: 10,
      filaments: [{ filamentId: pla.id, gramsPerPlate: 40 }],
      extras: [{ label: 'Magnet', quantity: 2, unitPriceCt: 15, per: 'part' }],
      pricesChanged: false,
    });
    expect(job.snapshot.printer).toMatchObject({ id: printer.id, purchasePriceCt: 69900 });
    expect(job.snapshot.filaments).toEqual([
      expect.objectContaining({ id: pla.id, spoolPriceCt: 1999, spoolWeightG: 1000 }),
    ]);
    expect(job.snapshot.settings).toMatchObject({ electricityCtPerKwh: 35, vatRate: 0.19 });
    expect(job.result.plates).toBe(3);
    expect(job.result.grossCt).toBeGreaterThan(1);
    expect((await user.get(`/api/jobs/${job.id}`)).body.job.result).toEqual(job.result);
  });

  it('gives the same result as POST /api/calc', async () => {
    const body = jobBody(printer.id, [pla.id, petg.id]);
    const calc = await user.post('/api/calc', body);
    expect(calc.status).toBe(200);
    const job = await createJob({}, [pla.id, petg.id]);
    expect(job.result).toEqual(calc.body.result);
    expect(job.result.filaments.map((f) => f.name)).toEqual(['PLA Basic schwarz', 'PETG']);
  });

  it('validates the input', async () => {
    const res = await user.post('/api/jobs', {
      ...jobBody(printer.id, []),
      title: '',
      quantity: 0,
    });
    expect(res.status).toBe(400);
    expect(res.body.fields.map((f) => f.field).sort()).toEqual(['quantity', 'title']);
    const fee = await user.post('/api/jobs', jobBody(printer.id, [], { marketplaceFee: 1 }));
    expect(fee.status).toBe(400);
  });

  it('rejects unknown printers, filaments and customers', async () => {
    const cases = [
      [jobBody(999, [pla.id]), 'printerId'],
      [jobBody(printer.id, [pla.id, 999]), 'filaments.1.filamentId'],
      [jobBody(printer.id, [pla.id], { customerId: 999 }), 'customerId'],
    ];
    for (const [body, field] of cases) {
      const res = await user.post('/api/jobs', body);
      expect(res.status).toBe(400);
      expect(res.body.fields).toEqual([{ field, code: 'not_found' }]);
    }
  });

  it('requires a session', async () => {
    const anonymous = client(ctx.app);
    expect((await anonymous.get('/api/jobs')).status).toBe(401);
    expect((await anonymous.post('/api/jobs', jobBody(printer.id, []))).status).toBe(401);
    expect((await anonymous.get('/api/jobs/export.csv')).status).toBe(401);
    expect((await anonymous.post('/api/calc', jobBody(printer.id, []))).status).toBe(401);
  });
});

describe('jobs: snapshot', () => {
  it('a saved quote does not change after a filament price change', async () => {
    const job = await createJob({ status: 'quote' });
    await user.put(`/api/filaments/${pla.id}`, { ...FILAMENT, spoolPriceCt: 3999 });
    const settings = (await user.get('/api/settings')).body.settings;
    await user.put('/api/settings', { ...settings, electricityCtPerKwh: 50 });

    const after = (await user.get(`/api/jobs/${job.id}`)).body.job;
    expect(after.result).toEqual(job.result);
    expect(after.snapshot).toEqual(job.snapshot);
    expect(after.pricesChanged).toBe(true);
    // the list and the export show the frozen price too
    expect((await user.get('/api/jobs')).body.jobs[0].grossCt).toBe(job.result.grossCt);
  });

  it('recalculate takes the current prices on purpose', async () => {
    const job = await createJob();
    await user.put(`/api/filaments/${pla.id}`, { ...FILAMENT, spoolPriceCt: 3999 });
    const res = await user.post(`/api/jobs/${job.id}/recalculate`);
    expect(res.status).toBe(200);
    expect(res.body.job.snapshot.filaments[0].spoolPriceCt).toBe(3999);
    expect(res.body.job.result.materialCt).toBeCloseTo(job.result.materialCt * (3999 / 1999), 6);
    expect(res.body.job.pricesChanged).toBe(false);
  });

  it('editing keeps frozen prices; a newly added filament gets its current price', async () => {
    const job = await createJob();
    await user.put(`/api/filaments/${pla.id}`, { ...FILAMENT, spoolPriceCt: 3999 });
    await user.put(`/api/filaments/${petg.id}`, { ...FILAMENT, name: 'PETG', spoolPriceCt: 2222 });
    const res = await user.put(
      `/api/jobs/${job.id}`,
      jobBody(printer.id, [pla.id, petg.id], { title: 'Neu', quantity: 20 }),
    );
    expect(res.status).toBe(200);
    const updated = res.body.job;
    expect(updated.title).toBe('Neu');
    expect(updated.snapshot.filaments.map((f) => [f.id, f.spoolPriceCt])).toEqual([
      [pla.id, 1999],
      [petg.id, 2222],
    ]);
    expect(updated.snapshot.settings).toEqual(job.snapshot.settings);
    const expected = calculateJob({
      ...jobBody(printer.id, []),
      quantity: 20,
      printer: updated.snapshot.printer,
      settings: updated.snapshot.settings,
      filaments: [
        { id: pla.id, name: 'x', gramsPerPlate: 40, spoolPriceCt: 1999, spoolWeightG: 1000 },
        { id: petg.id, name: 'y', gramsPerPlate: 50, spoolPriceCt: 2222, spoolWeightG: 1000 },
      ],
    });
    expect(updated.result.grossCt).toBeCloseTo(expected.grossCt, 6);
  });
});

describe('jobs: list, search, duplicate, delete', () => {
  it('filters by status and searches title, notes and customer', async () => {
    const customer = (await user.post('/api/customers', CUSTOMER)).body.customer;
    await createJob({ title: 'Schlüsselanhänger', status: 'quote', customerId: customer.id });
    await createJob({ title: 'Vase 100% Infill', notes: 'blau' });
    await createJob({ title: 'Ersatzteil', status: 'done' });

    const titles = async (query) =>
      (await user.get(`/api/jobs${query}`)).body.jobs.map((j) => j.title).sort();
    expect(await titles('')).toHaveLength(3);
    expect(await titles('?status=quote')).toEqual(['Schlüsselanhänger']);
    expect(await titles('?q=mustermann')).toEqual(['Schlüsselanhänger']);
    expect(await titles('?q=BLAU')).toEqual(['Vase 100% Infill']);
    expect(await titles('?q=100%25')).toEqual(['Vase 100% Infill']);
    expect(await titles('?q=%25')).toEqual(['Vase 100% Infill']);
    expect(await titles('?q=_')).toEqual([]);
    expect((await user.get('/api/jobs?status=paid')).status).toBe(400);

    const [summary] = (await user.get('/api/jobs?status=quote')).body.jobs;
    expect(summary).toMatchObject({ customerName: 'Max Mustermann', quantity: 10 });
    expect(summary.grossCt).toBeGreaterThan(0);
  });

  it('duplicates as a new draft with current prices', async () => {
    const job = await createJob({ status: 'order' });
    await user.put(`/api/filaments/${pla.id}`, { ...FILAMENT, spoolPriceCt: 2999 });
    const res = await user.post(`/api/jobs/${job.id}/duplicate`, { title: 'Halterung (Kopie)' });
    expect(res.status).toBe(201);
    const copy = res.body.job;
    expect(copy.id).not.toBe(job.id);
    expect(copy).toMatchObject({ title: 'Halterung (Kopie)', status: 'draft', quantity: 10 });
    expect(copy.extras).toEqual(job.extras);
    expect(copy.snapshot.filaments[0].spoolPriceCt).toBe(2999);
    // without a title the copy keeps the original title
    expect((await user.post(`/api/jobs/${job.id}/duplicate`)).body.job.title).toBe('Halterung');
  });

  it('deletes a job with its filament and extra rows', async () => {
    const job = await createJob();
    expect((await user.delete(`/api/jobs/${job.id}`)).status).toBe(204);
    expect((await user.get(`/api/jobs/${job.id}`)).status).toBe(404);
    const count = (table) => ctx.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n;
    expect(count('job_filaments')).toBe(0);
    expect(count('job_extras')).toBe(0);
  });

  it('printers and filaments used in jobs cannot be deleted', async () => {
    await createJob();
    expect((await user.delete(`/api/printers/${printer.id}`)).body.error).toBe('in_use');
    expect((await user.delete(`/api/filaments/${pla.id}`)).body.error).toBe('in_use');
    expect((await user.delete(`/api/filaments/${petg.id}`)).status).toBe(204);
  });

  it('an archived filament still works in its jobs', async () => {
    const job = await createJob();
    await user.put(`/api/filaments/${pla.id}`, { ...FILAMENT, archived: true });
    expect((await user.get(`/api/jobs/${job.id}`)).status).toBe(200);
    expect((await user.post(`/api/jobs/${job.id}/recalculate`)).status).toBe(200);
  });
});

describe('customers', () => {
  it('can be created, edited and deleted; deleting unlinks jobs', async () => {
    const res = await user.post('/api/customers', CUSTOMER);
    expect(res.status).toBe(201);
    const customer = res.body.customer;
    expect(customer).toMatchObject(CUSTOMER);
    const edited = await user.put(`/api/customers/${customer.id}`, { name: 'Erika', email: '' });
    expect(edited.body.customer).toMatchObject({ name: 'Erika', email: null, address: null });
    expect((await user.post('/api/customers', { name: 'X', email: 'nope' })).status).toBe(400);

    const job = await createJob({ customerId: customer.id });
    expect(job.customer).toMatchObject({ name: 'Erika' });
    expect((await user.delete(`/api/customers/${customer.id}`)).status).toBe(204);
    const after = (await user.get(`/api/jobs/${job.id}`)).body.job;
    expect(after.customerId).toBeNull();
    expect(after.customer).toBeNull();
  });
});

describe('CSV export', () => {
  it('uses semicolons, German numbers and a BOM for Excel', async () => {
    const job = await createJob({ title: 'Halter; "groß"', notes: '=HYPERLINK("x")' });
    await createJob({ title: 'Andere', status: 'done' });
    const res = await user.get('/api/jobs/export.csv?status=draft');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="auftraege-\d{4}-\d{2}-\d{2}\.csv"$/,
    );
    expect(res.text.startsWith('\uFEFF')).toBe(true);
    const lines = res.text.slice(1).trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      'Datum;Titel;Status;Kunde;Stückzahl;Platten;Druckzeit (h);Material (g);Selbstkosten (€);Netto (€);USt (€);Brutto (€);Brutto pro Teil (€);Gewinn (€);Notizen',
    );
    const cells = lines[1].split(';');
    expect(cells[0]).toMatch(/^\d{2}\.\d{2}\.\d{4}$/);
    expect(lines[1]).toContain('"Halter; ""groß"""');
    expect(lines[1]).toContain(';Entwurf;;10;3;6,00;');
    const gross = (Math.round(job.result.grossCt) / 100).toFixed(2).replace('.', ',');
    expect(lines[1]).toContain(`;${gross};`);
    expect(lines[1].endsWith(`;"'=HYPERLINK(""x"")"`)).toBe(true);
  });
});
