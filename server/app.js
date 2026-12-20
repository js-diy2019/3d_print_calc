import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { apiNotFound, errorHandler } from './middleware/errorHandler.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Build the Express app. Does not listen on a port, so tests can use it directly.
 * @param {{ db: import('better-sqlite3').Database, config: ReturnType<typeof import('./config.js').loadConfig> }} deps
 */
export function createApp({ db, config }) {
  const app = express();

  app.disable('x-powered-by');
  // Traefik sits in front of the app
  app.set('trust proxy', 1);
  app.locals.db = db;
  app.locals.config = config;

  app.get('/healthz', (_req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true });
  });

  app.use(express.json({ limit: '1mb' }));

  // API routes are added here in later phases
  app.use('/api', apiNotFound);

  // shared/ is imported by the frontend as well (calculation logic)
  app.use('/shared', express.static(path.join(ROOT, 'shared')));
  app.use(express.static(path.join(ROOT, 'public')));

  app.use(errorHandler);
  return app;
}
