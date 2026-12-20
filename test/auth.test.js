import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { setupTestApp, createUser, client, loginAs, ORIGIN, PASSWORD } from './helpers.js';
import { hashToken } from '../server/auth/tokens.js';
import { createAdmin } from '../server/auth/users.js';

let ctx;
beforeEach(() => {
  ctx = setupTestApp();
});
afterEach(() => ctx.db.close());

function sessionCookie(res) {
  return (res.headers['set-cookie'] ?? []).find((c) => c.startsWith('sid='));
}

/** Insert an invite directly; returns the raw token. */
function insertInvite(
  db,
  { token = 'test-token-' + Math.random(), email = null, days = 7, usedAt = null } = {},
) {
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    'INSERT INTO invites (token_hash, email, expires_at, used_at) VALUES (?, ?, ?, ?)',
  ).run(hashToken(token), email, expiresAt, usedAt);
  return token;
}

describe('login', () => {
  it('logs in with correct credentials and sets a safe session cookie', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const c = client(ctx.app);
    const res = await c.post('/api/auth/login', { email: 'Anna@Example.com ', password: PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ email: 'anna@example.com', role: 'user' });
    expect(res.body.user.passwordHash).toBeUndefined();

    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/SameSite=Lax/i);
    expect(cookie).toMatch(/Max-Age=2592000/); // 30 days
    expect(cookie).toMatch(/Path=\//);

    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe('anna@example.com');
  });

  it('marks the cookie Secure when APP_URL is https', async () => {
    const { loadConfig } = await import('../server/config.js');
    const { createApp } = await import('../server/app.js');
    const config = loadConfig({ NODE_ENV: 'test', APP_URL: 'https://druck.example.com' });
    const app = createApp({ db: ctx.db, config });
    await createUser(ctx.db, { email: 'anna@example.com' });
    const res = await request(app)
      .post('/api/auth/login')
      .set('Origin', 'https://druck.example.com')
      .send({ email: 'anna@example.com', password: PASSWORD });
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toMatch(/Secure/);
  });

  it('stores only the hash of the session token', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const res = await client(ctx.app).post('/api/auth/login', {
      email: 'anna@example.com',
      password: PASSWORD,
    });
    const token = decodeURIComponent(sessionCookie(res).split(';')[0].slice('sid='.length));
    const ids = ctx.db.prepare('SELECT id FROM sessions').pluck().all();
    expect(ids).toEqual([hashToken(token)]);
    expect(ids).not.toContain(token);
  });

  it('rejects a wrong password and an unknown email with the same answer', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const c = client(ctx.app);
    const wrong = await c.post('/api/auth/login', {
      email: 'anna@example.com',
      password: 'nope nope nope',
    });
    const unknown = await c.post('/api/auth/login', {
      email: 'bob@example.com',
      password: PASSWORD,
    });
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body).toEqual({ error: 'invalid_credentials' });
      expect(sessionCookie(res)).toBeUndefined();
    }
  });

  it('rejects an incomplete request with 400', async () => {
    const res = await client(ctx.app).post('/api/auth/login', { email: 'anna@example.com' });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('validation_failed');
    expect(res.body.fields.map((f) => f.field)).toContain('password');
  });

  it('a deactivated user cannot log in', async () => {
    await createUser(ctx.db, { email: 'anna@example.com', isActive: false });
    const res = await client(ctx.app).post('/api/auth/login', {
      email: 'anna@example.com',
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'invalid_credentials' });
  });

  it('records the last login time', async () => {
    const id = await createUser(ctx.db, { email: 'anna@example.com' });
    await loginAs(ctx.app, 'anna@example.com');
    const last = ctx.db.prepare('SELECT last_login_at FROM users WHERE id = ?').pluck().get(id);
    expect(last).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
});

describe('session', () => {
  it('GET /api/auth/me without a session → 401', async () => {
    const res = await request(ctx.app).get('/api/auth/me');
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ error: 'unauthenticated' });
  });

  it('logout ends the session', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const c = await loginAs(ctx.app, 'anna@example.com');
    const res = await c.post('/api/auth/logout');
    expect(res.status).toBe(204);
    expect(sessionCookie(res)).toMatch(/sid=;/);
    expect(ctx.db.prepare('SELECT COUNT(*) FROM sessions').pluck().get()).toBe(0);
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  it('an expired session is not accepted', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const c = await loginAs(ctx.app, 'anna@example.com');
    ctx.db.prepare("UPDATE sessions SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    expect((await c.get('/api/auth/me')).status).toBe(401);
  });

  it('an invalid cookie is ignored', async () => {
    const res = await request(ctx.app)
      .get('/api/auth/me')
      .set('Cookie', 'sid=forged; other=%E0%A4%A');
    expect(res.status).toBe(401);
  });
});

describe('invites', () => {
  it('GET /api/invites/:token reports a valid invite', async () => {
    const token = insertInvite(ctx.db, { email: 'new@example.com' });
    const res = await request(ctx.app).get(`/api/invites/${token}`);
    expect(res.status).toBe(200);
    expect(res.body.email).toBe('new@example.com');
  });

  it('unknown, expired and used invites → 404', async () => {
    const expired = insertInvite(ctx.db, { days: -1 });
    const used = insertInvite(ctx.db, { usedAt: new Date().toISOString() });
    for (const token of ['does-not-exist', expired, used]) {
      expect((await request(ctx.app).get(`/api/invites/${token}`)).status).toBe(404);
      const res = await client(ctx.app).post(`/api/invites/${token}/accept`, {
        email: 'new@example.com',
        displayName: 'New',
        password: PASSWORD,
      });
      expect(res.status).toBe(404);
    }
    expect(ctx.db.prepare('SELECT COUNT(*) FROM users').pluck().get()).toBe(0);
  });

  it('accepting creates the account with default settings and logs in', async () => {
    const token = insertInvite(ctx.db);
    const c = client(ctx.app);
    const res = await c.post(`/api/invites/${token}/accept`, {
      email: 'New@Example.com',
      displayName: 'Neue Nutzerin',
      password: PASSWORD,
    });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({
      email: 'new@example.com',
      displayName: 'Neue Nutzerin',
      role: 'user',
    });
    expect(sessionCookie(res)).toBeDefined();
    expect((await c.get('/api/auth/me')).body.user.email).toBe('new@example.com');

    const settings = ctx.db
      .prepare('SELECT * FROM settings WHERE user_id = ?')
      .get(res.body.user.id);
    expect(settings).toMatchObject({ currency: 'EUR', vat_rate: 0.19, small_business: 0 });

    const invite = ctx.db.prepare('SELECT used_at, used_by FROM invites').get();
    expect(invite.used_by).toBe(res.body.user.id);
    expect(invite.used_at).not.toBeNull();

    // the new account can log in with its password
    await expect(loginAs(ctx.app, 'new@example.com')).resolves.toBeDefined();
  });

  it('an invite can be used only once', async () => {
    const token = insertInvite(ctx.db);
    const first = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      email: 'one@example.com',
      displayName: 'One',
      password: PASSWORD,
    });
    const second = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      email: 'two@example.com',
      displayName: 'Two',
      password: PASSWORD,
    });
    expect(first.status).toBe(201);
    expect(second.status).toBe(404);
    expect(ctx.db.prepare('SELECT COUNT(*) FROM users').pluck().get()).toBe(1);
  });

  it('an invite bound to an email always creates that account', async () => {
    const token = insertInvite(ctx.db, { email: 'bound@example.com' });
    const res = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      email: 'other@example.com',
      displayName: 'Bound',
      password: PASSWORD,
    });
    expect(res.status).toBe(201);
    expect(res.body.user.email).toBe('bound@example.com');
  });

  it('an open invite needs an email address', async () => {
    const token = insertInvite(ctx.db);
    const res = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      displayName: 'No Mail',
      password: PASSWORD,
    });
    expect(res.status).toBe(400);
    expect(res.body.fields).toEqual([{ field: 'email', code: 'invalid_type' }]);
  });

  it('rejects a password shorter than 10 characters', async () => {
    const token = insertInvite(ctx.db);
    const res = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      email: 'new@example.com',
      displayName: 'New',
      password: '123456789',
    });
    expect(res.status).toBe(400);
    expect(res.body.fields.map((f) => f.field)).toEqual(['password']);
    // the invite stays usable
    expect((await request(ctx.app).get(`/api/invites/${token}`)).status).toBe(200);
  });

  it('rejects an email that already has an account', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const token = insertInvite(ctx.db);
    const res = await client(ctx.app).post(`/api/invites/${token}/accept`, {
      email: 'ANNA@example.com',
      displayName: 'Anna 2',
      password: PASSWORD,
    });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'email_taken' });
  });

  it('there is no way to sign up without an invite', async () => {
    const c = client(ctx.app);
    for (const url of ['/api/auth/register', '/api/auth/signup', '/api/users', '/api/invites']) {
      const res = await c.post(url, { email: 'x@example.com', password: PASSWORD });
      expect(res.status).toBe(404);
    }
    expect(ctx.db.prepare('SELECT COUNT(*) FROM users').pluck().get()).toBe(0);
  });
});

describe('admin', () => {
  let admin;
  let adminId;
  let userId;
  beforeEach(async () => {
    adminId = await createUser(ctx.db, { email: 'admin@example.com', role: 'admin' });
    userId = await createUser(ctx.db, { email: 'anna@example.com' });
    admin = await loginAs(ctx.app, 'admin@example.com');
  });

  const ADMIN_ROUTES = [
    ['get', '/api/admin/invites'],
    ['post', '/api/admin/invites'],
    ['delete', '/api/admin/invites/1'],
    ['get', '/api/admin/users'],
    ['patch', '/api/admin/users/1'],
  ];

  it('non-admins get 404 on every admin route', async () => {
    const anna = await loginAs(ctx.app, 'anna@example.com');
    for (const [method, url] of ADMIN_ROUTES) {
      const res = await anna[method](url, { isActive: false });
      expect(res.status, `${method} ${url}`).toBe(404);
    }
    expect(ctx.db.prepare('SELECT COUNT(*) FROM invites').pluck().get()).toBe(0);
    expect(ctx.db.prepare('SELECT is_active FROM users WHERE id = ?').pluck().get(adminId)).toBe(1);
  });

  it('without a session admin routes → 401', async () => {
    for (const [method, url] of ADMIN_ROUTES) {
      const res = await client(ctx.app)[method](url, {});
      expect(res.status, `${method} ${url}`).toBe(401);
    }
  });

  it('creates an invite link that works once and stores only the token hash', async () => {
    const res = await admin.post('/api/admin/invites', { email: 'Neu@Example.com' });
    expect(res.status).toBe(201);
    expect(res.body.email).toBe('neu@example.com');
    expect(res.body.url).toMatch(new RegExp(`^${ORIGIN}/#/invite/[A-Za-z0-9_-]{43}$`));

    const token = res.body.url.split('/').pop();
    const row = ctx.db.prepare('SELECT * FROM invites WHERE id = ?').get(res.body.id);
    expect(row.token_hash).toBe(hashToken(token));
    expect(row.created_by).toBe(adminId);
    // valid for 7 days
    const days = (Date.parse(row.expires_at) - Date.now()) / (24 * 60 * 60 * 1000);
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThanOrEqual(7);

    expect((await request(ctx.app).get(`/api/invites/${token}`)).status).toBe(200);
  });

  it('lists invites with their status', async () => {
    await admin.post('/api/admin/invites', {});
    insertInvite(ctx.db, { days: -1 });
    const res = await admin.get('/api/admin/invites');
    expect(res.status).toBe(200);
    expect(res.body.invites.map((i) => i.status).sort()).toEqual(['expired', 'open']);
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
  });

  it('revokes an open invite', async () => {
    const created = await admin.post('/api/admin/invites', {});
    const token = created.body.url.split('/').pop();
    const res = await admin.delete(`/api/admin/invites/${created.body.id}`);
    expect(res.status).toBe(204);
    expect((await request(ctx.app).get(`/api/invites/${token}`)).status).toBe(404);
    expect((await admin.delete(`/api/admin/invites/${created.body.id}`)).status).toBe(404);
    expect((await admin.delete('/api/admin/invites/abc')).status).toBe(404);
  });

  it('lists users', async () => {
    const res = await admin.get('/api/admin/users');
    expect(res.status).toBe(200);
    expect(res.body.users.map((u) => u.email)).toEqual(['admin@example.com', 'anna@example.com']);
    expect(JSON.stringify(res.body)).not.toMatch(/password/i);
  });

  it('deactivating a user ends their sessions and blocks login; reactivating allows it', async () => {
    const anna = await loginAs(ctx.app, 'anna@example.com');
    const res = await admin.patch(`/api/admin/users/${userId}`, { isActive: false });
    expect(res.status).toBe(200);
    expect(res.body.user.isActive).toBe(false);

    expect((await anna.get('/api/auth/me')).status).toBe(401);
    await expect(loginAs(ctx.app, 'anna@example.com')).rejects.toThrow(/401/);

    await admin.patch(`/api/admin/users/${userId}`, { isActive: true });
    await expect(loginAs(ctx.app, 'anna@example.com')).resolves.toBeDefined();
  });

  it('an admin cannot deactivate themselves', async () => {
    const res = await admin.patch(`/api/admin/users/${adminId}`, { isActive: false });
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ error: 'cannot_deactivate_self' });
  });

  it('unknown user → 404, invalid body → 400', async () => {
    expect((await admin.patch('/api/admin/users/999', { isActive: false })).status).toBe(404);
    expect((await admin.patch(`/api/admin/users/${userId}`, { isActive: 'no' })).status).toBe(400);
  });
});

describe('create-admin (CLI)', () => {
  it('creates an admin with default settings who can log in', async () => {
    const id = await createAdmin(ctx.db, { email: 'Chef@Example.com', password: PASSWORD });
    const user = ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    expect(user).toMatchObject({ email: 'chef@example.com', display_name: 'chef', role: 'admin' });
    expect(user.password_hash).toMatch(/^\$argon2id\$/);
    expect(ctx.db.prepare('SELECT COUNT(*) FROM settings WHERE user_id = ?').pluck().get(id)).toBe(
      1,
    );

    const c = await loginAs(ctx.app, 'chef@example.com');
    expect((await c.get('/api/admin/users')).status).toBe(200);
  });

  it('rejects short passwords, invalid emails and existing accounts', async () => {
    await expect(
      createAdmin(ctx.db, { email: 'a@example.com', password: 'short' }),
    ).rejects.toThrow(/at least 10/);
    await expect(
      createAdmin(ctx.db, { email: 'not-an-email', password: PASSWORD }),
    ).rejects.toThrow(/Invalid email/);
    await createAdmin(ctx.db, { email: 'a@example.com', password: PASSWORD });
    await expect(
      createAdmin(ctx.db, { email: 'A@example.com', password: PASSWORD }),
    ).rejects.toThrow(/already exists/);
  });
});

describe('security', () => {
  it('state-changing requests need the right Origin', async () => {
    await createUser(ctx.db, { email: 'anna@example.com' });
    const body = { email: 'anna@example.com', password: PASSWORD };
    const missing = await request(ctx.app).post('/api/auth/login').send(body);
    const foreign = await request(ctx.app)
      .post('/api/auth/login')
      .set('Origin', 'https://evil.example')
      .send(body);
    for (const res of [missing, foreign]) {
      expect(res.status).toBe(403);
      expect(res.body).toEqual({ error: 'origin_not_allowed' });
    }
  });

  it('state-changing requests need Content-Type: application/json', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .type('form')
      .send('email=anna@example.com&password=x');
    expect(res.status).toBe(415);
    expect(res.body).toEqual({ error: 'json_required' });
  });

  it('invalid JSON → 400', async () => {
    const res = await request(ctx.app)
      .post('/api/auth/login')
      .set('Origin', ORIGIN)
      .set('Content-Type', 'application/json')
      .send('{"email":');
    expect(res.status).toBe(400);
    expect(res.body).toEqual({ error: 'invalid_json' });
  });

  it('limits login attempts per IP', async () => {
    const limited = setupTestApp({ rateLimit: { max: 3 } });
    const c = client(limited.app);
    const attempt = () =>
      c.post('/api/auth/login', { email: 'x@example.com', password: 'wrong password' });
    for (let i = 0; i < 3; i++) expect((await attempt()).status).toBe(401);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({ error: 'too_many_attempts' });
    limited.db.close();
  });

  it('limits invite acceptance per IP', async () => {
    const limited = setupTestApp({ rateLimit: { max: 2 } });
    const c = client(limited.app);
    const attempt = () => c.post('/api/invites/nope/accept', {});
    expect((await attempt()).status).toBe(404);
    expect((await attempt()).status).toBe(404);
    expect((await attempt()).status).toBe(429);
    limited.db.close();
  });

  it('sends security headers with a strict Content Security Policy', async () => {
    const res = await request(ctx.app).get('/');
    const csp = res.headers['content-security-policy'];
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toContain('unsafe-inline');
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
