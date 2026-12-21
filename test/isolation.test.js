// Hard rule 1: user B can neither read, update nor delete user A's data (always 404).
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { setupTestApp, createUser, loginAs } from './helpers.js';
import { PRINTER, FILAMENT } from './data.js';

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
