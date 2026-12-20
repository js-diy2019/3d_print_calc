import { loadConfig } from './config.js';
import { openDb, migrate } from './db/index.js';
import { createApp } from './app.js';

const config = loadConfig();
const db = openDb(config.databasePath);

const applied = migrate(db);
if (applied.length > 0) console.log(`Applied migrations: ${applied.join(', ')}`);

const app = createApp({ db, config });
const server = app.listen(config.port, () => {
  console.log(`3d_print_calc listening on port ${config.port} (${config.env})`);
});

function shutdown(signal) {
  console.log(`${signal} received, shutting down`);
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // force exit if open connections keep the server alive
  setTimeout(() => process.exit(1), 10_000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
