// Spool inventory: spools, movements and the deduction by finished jobs.
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupTestApp, createUser, loginAs, client } from './helpers.js';
import { PRINTER, FILAMENT, jobBody } from './data.js';
import { materialConsumption, planConsumption } from '../shared/calc.js';
import { spoolGroups } from '../public/js/stock-model.js';
import { stockShortages } from '../public/js/calculator-model.js';

describe('planConsumption', () => {
  const spools = [
    { id: 1, remainingG: 100 },
    { id: 2, remainingG: 1000 },
  ];

  it('uses up the first spool before the next one', () => {
    expect(planConsumption(80, spools)).toEqual({ items: [{ spoolId: 1, grams: 80 }], missing: 0 });
    expect(planConsumption(130.5, spools)).toEqual({
      items: [
        { spoolId: 1, grams: 100 },
        { spoolId: 2, grams: 30.5 },
      ],
      missing: 0,
    });
  });

  it('never takes more than there is', () => {
    expect(planConsumption(1200, spools).missing).toBe(100);
    expect(planConsumption(5, [])).toEqual({ items: [], missing: 5 });
    expect(planConsumption(5, [{ id: 1, remainingG: 0 }]).items).toEqual([]);
  });
});

describe('materialConsumption', () => {
  it('adds the waste and sums up rows of the same filament', () => {
    const result = {
      filaments: [
        { id: 1, grams: 100 },
        { id: 2, grams: 0 },
        { id: 1, grams: 50 },
      ],
    };
    expect(materialConsumption(result, 0.1)).toEqual([{ filamentId: 1, grams: 165 }]);
  });
});

describe('spoolGroups (spool choice in the job view)', () => {
  const spools = [
    { id: 1, filamentId: 7, remainingG: 20 },
    { id: 2, filamentId: 7, remainingG: 500 },
    { id: 3, filamentId: 7, remainingG: 500 },
    { id: 4, filamentId: 8, remainingG: 500 },
  ];
  const needed = [{ filamentId: 7, grams: 50 }];

  it('suggests as many spools as needed, in the given order', () => {
    const [group] = spoolGroups({ stock: { needed, consumed: [] } }, spools);
    expect(group.spools.map((s) => s.id)).toEqual([1, 2, 3]);
    expect(group.suggested).toEqual([1, 2]);
  });

  it('counts what the job took before as available and keeps the earlier choice', () => {
    const consumed = [{ spoolId: 3, filamentId: 7, grams: 50 }];
    const [group] = spoolGroups({ stock: { needed, consumed } }, spools);
    expect(group.suggested).toEqual([3]);
    expect(group.spools.find((s) => s.id === 3).remainingG).toBe(550);
  });
});

describe('stockShortages (hint in the calculator)', () => {
  const result = { filaments: [{ id: 1, grams: 100 }] };
  const library = (stockG) => ({
    filaments: [{ id: 1, name: 'PLA', stockG }],
    settings: { materialWaste: 0.1 },
  });

  it('compares the need incl. waste with the stock', () => {
    expect(stockShortages(result, library(105))).toEqual([
      { name: 'PLA', needed: 110, available: 105 },
    ]);
    expect(stockShortages(result, library(110))).toEqual([]);
    expect(stockShortages(result, library(0))).toHaveLength(1);
  });

  it('skips filaments without recorded spools', () => {
    expect(stockShortages(result, library(null))).toEqual([]);
  });

  it('counts the own consumption of a finished job as available', () => {
    const consumed = [{ filamentId: 1, grams: 110 }];
    expect(stockShortages(result, library(0), { status: 'done', stock: { consumed } })).toEqual([]);
    const old = { status: 'done', stock: { consumed: [] } };
    expect(stockShortages(result, library(0), old)).toEqual([]);
  });
});

describe('inventory API', () => {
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
    petg = (await user.post('/api/filaments', { ...FILAMENT, name: 'PETG' })).body.filament;
  });
  afterEach(() => ctx.db.close());

  async function addSpool(weightG, extra = {}) {
    const res = await user.post('/api/spools', { filamentId: pla.id, weightG, ...extra });
    expect(res.status).toBe(201);
    return res.body.spool;
  }
  const spool = async (id) => (await user.get(`/api/spools/${id}`)).body.spool;
  const remaining = async (...spools) =>
    Promise.all(spools.map(async (s) => (await spool(s.id)).remainingG));
  const movements = async (id) => (await user.get(`/api/spools/${id}/movements`)).body.movements;

  /** One plate, so gramsPerPlate is the total weight. */
  const body = (grams, overrides = {}) =>
    jobBody(printer.id, [], {
      quantity: 1,
      partsPerPlate: 1,
      filaments: [{ filamentId: pla.id, gramsPerPlate: grams }],
      ...overrides,
    });
  async function createJob(grams, overrides) {
    const res = await user.post('/api/jobs', body(grams, overrides));
    expect(res.status).toBe(201);
    return res.body.job;
  }
  async function putJob(job, grams, overrides) {
    const res = await user.put(`/api/jobs/${job.id}`, body(grams, overrides));
    expect(res.status).toBe(200);
    return res.body.job;
  }

  describe('spools', () => {
    it('needs a login', async () => {
      expect((await client(ctx.app).get('/api/spools')).status).toBe(401);
    });

    it('adds spools, numbered per filament, with an "added" movement', async () => {
      const first = await addSpool(1000, { label: ' Regal ' });
      const second = await addSpool(250.5, { opened: true });
      const other = await addSpool(500, { filamentId: petg.id });
      expect(first).toMatchObject({
        number: 1,
        label: 'Regal',
        remainingG: 1000,
        opened: false,
        empty: false,
      });
      expect(second).toMatchObject({ number: 2, label: null, remainingG: 250.5, opened: true });
      expect(other.number).toBe(1);
      expect(await movements(first.id)).toEqual([
        expect.objectContaining({ kind: 'added', grams: 1000, jobId: null }),
      ]);
      // opened spools first
      const list = (await user.get(`/api/spools?filamentId=${pla.id}`)).body.spools;
      expect(list.map((s) => s.id)).toEqual([second.id, first.id]);
      expect((await user.get('/api/spools')).body.spools).toHaveLength(3);
    });

    it('validates the input', async () => {
      const bad = async (path, data, field) => {
        const res = await user.post(path, data);
        expect(res.status).toBe(400);
        expect(res.body.fields.map((f) => f.field)).toEqual([field]);
      };
      await bad('/api/spools', { filamentId: pla.id, weightG: 0 }, 'weightG');
      await bad('/api/spools', { filamentId: 999, weightG: 5 }, 'filamentId');
      const { id } = await addSpool(100);
      await bad(`/api/spools/${id}/correct`, { remainingG: -1 }, 'remainingG');
      await bad(`/api/spools/${id}/correct`, {}, 'remainingG');
    });

    it('corrects the remaining weight and records the difference', async () => {
      const { id } = await addSpool(1000);
      const res = await user.post(`/api/spools/${id}/correct`, {
        remainingG: 640.3,
        note: 'Waage',
      });
      expect(res.body.spool.remainingG).toBe(640.3);
      expect((await movements(id))[0]).toMatchObject({
        kind: 'corrected',
        grams: -359.7,
        note: 'Waage',
      });
      await user.post(`/api/spools/${id}/correct`, { remainingG: 640.3 });
      expect(await movements(id)).toHaveLength(2);
    });

    it('marks a spool as empty; a correction brings it back', async () => {
      const { id } = await addSpool(1000);
      const res = await user.post(`/api/spools/${id}/empty`);
      expect(res.body.spool).toMatchObject({ remainingG: 0, empty: true });
      const back = await user.post(`/api/spools/${id}/correct`, { remainingG: 30 });
      expect(back.body.spool).toMatchObject({ remainingG: 30, empty: false });
    });

    it('changes the label, deletes only unused spools', async () => {
      const a = await addSpool(1000);
      const b = await addSpool(1000);
      const res = await user.put(`/api/spools/${a.id}`, { label: 'Keller', opened: true });
      expect(res.body.spool).toMatchObject({ label: 'Keller', opened: true, remainingG: 1000 });
      await createJob(10, { status: 'done', spoolIds: [a.id] });
      const used = await user.delete(`/api/spools/${a.id}`);
      expect(used.status).toBe(409);
      expect(used.body.error).toBe('spool_in_use');
      expect((await user.delete(`/api/spools/${b.id}`)).status).toBe(204);
      expect((await user.get(`/api/spools/${b.id}`)).status).toBe(404);
    });

    it('shows the stock per filament; null without any spool', async () => {
      const get = async () => (await user.get(`/api/filaments/${pla.id}`)).body.filament;
      expect(await get()).toMatchObject({ stockG: null, spoolCount: 0 });
      const a = await addSpool(1000);
      await addSpool(250);
      expect(await get()).toMatchObject({ stockG: 1250, spoolCount: 2 });
      const list = (await user.get('/api/filaments')).body.filaments;
      expect(list.find((f) => f.id === pla.id)).toMatchObject({ stockG: 1250, spoolCount: 2 });
      expect(list.find((f) => f.id === petg.id).stockG).toBeNull();
      await user.post(`/api/spools/${a.id}/empty`);
      expect(await get()).toMatchObject({ stockG: 250, spoolCount: 1 });
    });

    it('deleting an unused filament deletes its spools', async () => {
      const { id } = await addSpool(1000);
      expect((await user.delete(`/api/filaments/${pla.id}`)).status).toBe(204);
      expect((await user.get(`/api/spools/${id}`)).status).toBe(404);
    });
  });

  describe('jobs', () => {
    it('marking a job as done deducts the consumption incl. waste from the chosen spools', async () => {
      const settings = (await user.get('/api/settings')).body.settings;
      await user.put('/api/settings', { ...settings, materialWaste: 0.1 });
      const a = await addSpool(1000);
      const b = await addSpool(1000);
      const job = await createJob(100);
      expect(await remaining(a, b)).toEqual([1000, 1000]);
      const done = await putJob(job, 100, { status: 'done', spoolIds: [b.id] });
      expect(await remaining(a, b)).toEqual([1000, 890]);
      expect(done.stock).toEqual({
        needed: [{ filamentId: pla.id, grams: 110 }],
        consumed: [{ spoolId: b.id, filamentId: pla.id, number: 2, label: null, grams: 110 }],
      });
      expect((await movements(b.id))[0]).toMatchObject({
        kind: 'consumed',
        grams: -110,
        jobId: job.id,
        jobTitle: 'Halterung',
      });
      expect((await spool(b.id)).opened).toBe(true);
    });

    it('counts all plates and each filament separately', async () => {
      const a = await addSpool(1000);
      const b = await addSpool(1000, { filamentId: petg.id });
      await createJob(0, {
        status: 'done',
        quantity: 10,
        partsPerPlate: 4,
        filaments: [
          { filamentId: pla.id, gramsPerPlate: 40 },
          { filamentId: petg.id, gramsPerPlate: 5 },
          { filamentId: pla.id, gramsPerPlate: 10 },
        ],
      });
      expect(await remaining(a, b)).toEqual([850, 985]);
    });

    it('suggestion: the opened spool first, the rest from the next one', async () => {
      const full = await addSpool(1000);
      const opened = await addSpool(30, { opened: true });
      await createJob(50, { status: 'done' });
      expect(await remaining(full, opened)).toEqual([980, 0]);
    });

    it('never goes below zero; no choice deducts nothing', async () => {
      const a = await addSpool(30);
      const job = await createJob(50, { status: 'done' });
      expect(await remaining(a)).toEqual([0]);
      expect(job.stock.consumed.map((c) => c.grams)).toEqual([30]);
      const b = await addSpool(1000);
      await createJob(50, { status: 'done', spoolIds: [] });
      expect(await remaining(b)).toEqual([1000]);
    });

    it('undoing "done" reverses the movements, also on a spool marked as empty', async () => {
      const a = await addSpool(100);
      const job = await createJob(80, { status: 'done' });
      await user.post(`/api/spools/${a.id}/empty`);
      expect(await spool(a.id)).toMatchObject({ remainingG: 0, empty: true });
      const undone = await putJob(job, 80, { status: 'order' });
      expect(undone.stock.consumed).toEqual([]);
      // 20 g were written off by marking it as empty
      expect(await spool(a.id)).toMatchObject({ remainingG: 80, empty: false, opened: false });
    });

    it('the spools of a finished job can be changed', async () => {
      const a = await addSpool(1000);
      const b = await addSpool(1000);
      const job = await createJob(100, { status: 'done' });
      expect(await remaining(a, b)).toEqual([900, 1000]);
      await putJob(job, 100, { status: 'done', spoolIds: [b.id] });
      expect(await remaining(a, b)).toEqual([1000, 900]);
    });

    it('rejects spools that do not fit the job and changes nothing', async () => {
      const a = await addSpool(1000);
      const other = await addSpool(1000, { filamentId: petg.id });
      const job = await createJob(100);
      for (const id of [other.id, 999]) {
        const res = await user.put(
          `/api/jobs/${job.id}`,
          body(100, { status: 'done', spoolIds: [a.id, id] }),
        );
        expect(res.status).toBe(400);
        expect(res.body.fields).toEqual([{ field: 'spoolIds.1', code: 'not_found' }]);
      }
      expect((await user.get(`/api/jobs/${job.id}`)).body.job.status).toBe('draft');
      expect(await remaining(a, other)).toEqual([1000, 1000]);
    });

    it('editing a finished job follows the new amount, same spool first', async () => {
      const a = await addSpool(1000);
      const b = await addSpool(200);
      const job = await createJob(100, { status: 'done', spoolIds: [b.id] });
      const [before] = await movements(b.id);
      await putJob(job, 100, { status: 'done', title: 'Neuer Titel' });
      expect((await movements(b.id))[0]).toMatchObject({
        id: before.id,
        createdAt: before.createdAt,
      });
      await putJob(job, 150, { status: 'done' });
      expect(await remaining(a, b)).toEqual([1000, 50]);
      await putJob(job, 250, { status: 'done' });
      expect(await remaining(a, b)).toEqual([950, 0]);
      await putJob(job, 0, { status: 'done', filaments: [] });
      expect(await remaining(a, b)).toEqual([1000, 200]);
    });

    it('a job done before the inventory existed is not deducted, not even when edited', async () => {
      const job = await createJob(100, { status: 'done' });
      const a = await addSpool(1000);
      await putJob(job, 100, { status: 'done', title: 'Neuer Titel' });
      await putJob(job, 300, { status: 'done' });
      await user.post(`/api/jobs/${job.id}/recalculate`);
      await putJob(job, 300, { status: 'order' });
      expect(await remaining(a)).toEqual([1000]);
    });

    it('duplicating and recalculating do not touch the stock; deleting keeps the consumption', async () => {
      const a = await addSpool(1000);
      const job = await createJob(100, { status: 'done' });
      const copy = (await user.post(`/api/jobs/${job.id}/duplicate`)).body.job;
      expect(copy.stock.consumed).toEqual([]);
      const settings = (await user.get('/api/settings')).body.settings;
      await user.put('/api/settings', { ...settings, materialWaste: 0.5 });
      await user.post(`/api/jobs/${job.id}/recalculate`);
      expect(await remaining(a)).toEqual([900]);
      expect((await user.delete(`/api/jobs/${job.id}`)).status).toBe(204);
      expect(await remaining(a)).toEqual([900]);
      expect((await movements(a.id))[0]).toMatchObject({
        kind: 'consumed',
        jobId: null,
        jobTitle: null,
      });
    });
  });
});
