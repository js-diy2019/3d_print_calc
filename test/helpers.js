import { loadConfig } from '../server/config.js';
import { openDb, migrate } from '../server/db/index.js';
import { createApp } from '../server/app.js';

/** Fresh in-memory database with all migrations applied, plus an app instance using it. */
export function setupTestApp() {
  const db = openDb(':memory:');
  migrate(db);
  const config = loadConfig({ NODE_ENV: 'test' });
  const app = createApp({ db, config });
  return { db, config, app };
}
