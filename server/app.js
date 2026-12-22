import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { apiNotFound, errorHandler } from './middleware/errorHandler.js';
import { authRateLimit, originCheck, securityHeaders } from './middleware/security.js';
import { loadUser } from './middleware/auth.js';
import { authRouter } from './routes/auth.js';
import { invitesRouter } from './routes/invites.js';
import { adminRouter } from './routes/admin.js';
import { printersRouter } from './routes/printers.js';
import { filamentsRouter } from './routes/filaments.js';
import { spoolsRouter } from './routes/spools.js';
import { settingsRouter } from './routes/settings.js';
import { customersRouter } from './routes/customers.js';
import { jobsRouter } from './routes/jobs.js';
import { calcRouter } from './routes/calc.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Build the Express app. Does not listen on a port, so tests can use it directly.
 * @param {object} deps
 * @param {import('better-sqlite3').Database} deps.db
 * @param {ReturnType<typeof import('./config.js').loadConfig>} deps.config
 * @param {{ max?: number, windowMinutes?: number }} [deps.rateLimit] login/invite limit
 */
export function createApp({ db, config, rateLimit = {} }) {
  const app = express();

  app.disable('x-powered-by');
  // Traefik sits in front of the app
  app.set('trust proxy', 1);
  app.locals.db = db;
  app.locals.config = config;

  app.use(securityHeaders());

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  // Separate counters, so failed logins don't block accepting an invite
  const loginLimiter = authRateLimit(rateLimit);
  const inviteLimiter = authRateLimit(rateLimit);

  const api = express.Router();
  api.use(originCheck(config));
  api.use(express.json({ limit: '1mb' }));
  api.use(loadUser(db));
  api.use('/auth', authRouter({ rateLimiter: loginLimiter }));
  api.use('/invites', invitesRouter({ rateLimiter: inviteLimiter }));
  api.use('/admin', adminRouter());
  api.use('/printers', printersRouter());
  api.use('/filaments', filamentsRouter());
  api.use('/spools', spoolsRouter());
  api.use('/settings', settingsRouter());
  api.use('/customers', customersRouter());
  api.use('/jobs', jobsRouter());
  api.use('/calc', calcRouter());
  api.use(apiNotFound);
  app.use('/api', api);

  // shared/ is imported by the frontend as well (calculation logic)
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  app.use(express.static(path.join(ROOT, 'public')));

  app.use(errorHandler);
  return app;
}
