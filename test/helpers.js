import request from 'supertest';
import { loadConfig } from '../server/config.js';
import { openDb, migrate } from '../server/db/index.js';
import { createApp } from '../server/app.js';
import { hashPassword } from '../server/auth/passwords.js';
import { insertUser } from '../server/auth/users.js';

export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'correct horse battery';

/** Fresh in-memory database with all migrations applied, plus an app instance using it. */
export function setupTestApp({ rateLimit = { max: 1000 } } = {}) {
  const db = openDb(':memory:');
  migrate(db);
  const config = loadConfig({ NODE_ENV: 'test', APP_URL: ORIGIN });
  const app = createApp({ db, config, rateLimit });
  return { db, config, app };
}

/** Insert a user directly (with default settings). Returns the user id. */
export async function createUser(
  db,
  { email, role = 'user', password = PASSWORD, isActive = true },
) {
  const id = insertUser(db, {
    email,
    displayName: email.split('@')[0],
    passwordHash: await hashPassword(password),
    role,
  });
  if (!isActive) db.prepare('UPDATE users SET is_active = 0 WHERE id = ?').run(id);
  return id;
}

/**
 * A supertest agent (keeps cookies) whose state-changing requests send the
 * Origin header and JSON, like the frontend does.
 */
export function client(app) {
  const agent = request.agent(app);
  const send =
    (method) =>
    (url, body = {}) =>
      agent[method](url).set('Origin', ORIGIN).set('Content-Type', 'application/json').send(body);
  return {
    agent,
    get: (url) => agent.get(url),
    post: send('post'),
    put: send('put'),
    patch: send('patch'),
    delete: send('delete'),
  };
}

/** Log in and return a client holding the session cookie. */
export async function loginAs(app, email, password = PASSWORD) {
  const c = client(app);
  const res = await c.post('/api/auth/login', { email, password });
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status}`);
  return c;
}
