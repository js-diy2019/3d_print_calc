import { hashPassword, MIN_PASSWORD_LENGTH } from './passwords.js';

export function normalizeEmail(email) {
  return String(email).trim().toLowerCase();
}

/** Public representation of a user (never includes the password hash). */
export function toPublicUser(row) {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    ...(row.is_active !== undefined && { isActive: row.is_active === 1 }),
    ...(row.created_at !== undefined && { createdAt: row.created_at }),
    ...(row.last_login_at !== undefined && { lastLoginAt: row.last_login_at }),
  };
}

export function findUserByEmail(db, email) {
  return db.prepare('SELECT * FROM users WHERE email = ?').get(normalizeEmail(email));
}

/**
 * Insert a user together with their default settings row.
 * The caller hashes the password and runs this inside a transaction if needed.
 */
export function insertUser(db, { email, displayName, passwordHash, role = 'user' }) {
  const userId = db
    .prepare('INSERT INTO users (email, display_name, password_hash, role) VALUES (?, ?, ?, ?)')
    .run(normalizeEmail(email), displayName, passwordHash, role).lastInsertRowid;
  db.prepare('INSERT INTO settings (user_id) VALUES (?)').run(userId);
  return Number(userId);
}

/** Used by the CLI: create the first (or another) admin account with a password. */
export async function createAdmin(db, { email, password, displayName }) {
  const normalized = normalizeEmail(email);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)) {
    throw new Error(`Invalid email address: ${email}`);
  }
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must have at least ${MIN_PASSWORD_LENGTH} characters`);
  }
  if (findUserByEmail(db, normalized)) {
    throw new Error(`A user with the email ${normalized} already exists`);
  }
  const passwordHash = await hashPassword(password);
  return insertUser(db, {
    email: normalized,
    displayName: displayName || normalized.split('@')[0],
    passwordHash,
    role: 'admin',
  });
}
