// Command line tools. Usage:
//   node server/cli.js create-admin <email> [--name "Display Name"]
//   node server/cli.js backup [--dir <folder>] [--keep <count>]
//
// The password is asked for interactively (hidden input), or read from stdin when piped:
//   echo 'secret password' | docker compose exec -T app node server/cli.js create-admin me@example.com
import fs from 'node:fs';
import path from 'node:path';
import { loadConfig } from './config.js';
import { openDb, migrate } from './db/index.js';
import { createAdmin, findUserByEmail, normalizeEmail } from './auth/users.js';
import { MIN_PASSWORD_LENGTH } from './auth/passwords.js';
import { backupDatabase } from './db/backup.js';

const USAGE = `Usage:
  node server/cli.js create-admin <email> [--name "Display Name"]
  node server/cli.js backup [--dir <folder>] [--keep <count>]
      Default folder: "backups" next to the database file. Default: keep 14 backups.`;

/** The value after an option such as `--name`, or undefined. */
function option(args, name) {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (value === undefined || value.startsWith('--')) throw new Error(`${name} needs a value`);
  return value;
}

// Characters typed (or pasted) beyond the current line, kept for the next prompt
let pending = '';

/** Read a line from a TTY without echoing it. */
function promptHidden(question) {
  return new Promise((resolve, reject) => {
    const { stdin, stdout } = process;
    stdout.write(question);
    let value = '';

    const cleanup = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
    };

    // returns true when the line is complete
    const consume = (text) => {
      for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (char === '\r' || char === '\n' || char === '\u0004') {
          // treat "\r\n" as one line break
          const rest = text.slice(char === '\r' && text[i + 1] === '\n' ? i + 2 : i + 1);
          pending = rest;
          cleanup();
          stdout.write('\n');
          resolve(value);
          return true;
        }
        if (char === '\u0003') {
          pending = '';
          cleanup();
          stdout.write('\n');
          reject(new Error('Cancelled'));
          return true;
        }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
      return false;
    };

    const onData = (chunk) => consume(chunk);

    stdin.setRawMode(true);
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
    const buffered = pending;
    pending = '';
    if (!consume(buffered)) stdin.resume();
  });
}

/** Read the first line from piped stdin. */
async function readStdinLine() {
  let data = '';
  for await (const chunk of process.stdin) data += chunk;
  return data.split(/\r?\n/)[0];
}

async function askPassword() {
  if (!process.stdin.isTTY) return readStdinLine();
  const first = await promptHidden(`Password (at least ${MIN_PASSWORD_LENGTH} characters): `);
  const second = await promptHidden('Repeat password: ');
  if (first !== second) throw new Error('Passwords do not match');
  return first;
}

async function createAdminCommand(args) {
  const email = args.find((arg) => !arg.startsWith('--'));
  const displayName = option(args, '--name');
  if (!email) throw new Error(USAGE);

  const config = loadConfig();
  const db = openDb(config.databasePath);
  try {
    migrate(db);
    // check before asking for the password (createAdmin checks again)
    if (findUserByEmail(db, email)) {
      throw new Error(`A user with the email ${normalizeEmail(email)} already exists`);
    }
    const password = await askPassword();
    const id = await createAdmin(db, { email, password, displayName });
    console.log(`Admin account created (id ${id}). Log in at ${config.appUrl}`);
  } finally {
    db.close();
  }
}

async function backupCommand(args) {
  const config = loadConfig();
  const dir = option(args, '--dir') ?? path.join(path.dirname(config.databasePath), 'backups');
  const keepText = option(args, '--keep') ?? '14';
  const keep = Number(keepText);
  if (!/^\d+$/.test(keepText) || keep < 1) throw new Error('--keep must be a whole number ≥ 1');
  // openDb would create an empty database
  if (!fs.existsSync(config.databasePath)) {
    throw new Error(`No database at ${config.databasePath}`);
  }
  const db = openDb(config.databasePath);
  try {
    const { file, removed } = await backupDatabase(db, dir, { keep });
    console.log(`Backup written: ${file}`);
    if (removed.length > 0) console.log(`Old backups removed: ${removed.join(', ')}`);
  } finally {
    db.close();
  }
}

const commands = { 'create-admin': createAdminCommand, backup: backupCommand };

const [command, ...args] = process.argv.slice(2);
const run = commands[command];
if (!run) {
  console.error(USAGE);
  process.exit(1);
}
try {
  await run(args);
} catch (error) {
  console.error(`Error: ${error.message}`);
  process.exit(1);
}
