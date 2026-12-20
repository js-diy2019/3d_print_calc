import { describe, it, expect, afterEach } from 'vitest';
import request from 'supertest';
import { setupTestApp } from './helpers.js';

let ctx;
afterEach(() => ctx?.db.close());

describe('app skeleton', () => {
  it('GET /healthz returns {"ok":true}', async () => {
    ctx = setupTestApp();
    const res = await request(ctx.app).get('/healthz');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true });
  });

  it('serves the frontend from public/', async () => {
    ctx = setupTestApp();
    const res = await request(ctx.app).get('/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
    expect(res.text).toContain('<main id="app">');
  });

  it('serves shared/calc.js to the browser', async () => {
    ctx = setupTestApp();
    const res = await request(ctx.app).get('/shared/calc.js');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
  });

  it('unknown API routes return JSON 404', async () => {
    ctx = setupTestApp();
    const res = await request(ctx.app).get('/api/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not_found' });
  });
});
