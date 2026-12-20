import { generateToken, hashToken } from './tokens.js';

export const SESSION_COOKIE = 'sid';

const nowIso = () => new Date().toISOString();

/** Create a session and return the raw token for the cookie (only its hash is stored). */
export function createSession(db, userId, { days, userAgent }) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (id, user_id, expires_at, user_agent) VALUES (?, ?, ?, ?)').run(
    hashToken(token),
    userId,
    expiresAt,
    userAgent?.slice(0, 300) ?? null,
  );
  return { token, expiresAt };
}

/** The active user belonging to a session token, or undefined. */
export function findSessionUser(db, token) {
  if (!token) return undefined;
  return db
    .prepare(
      `SELECT u.id, u.email, u.display_name, u.role, s.id AS session_id
         FROM sessions s JOIN users u ON u.id = s.user_id
        WHERE s.id = ? AND s.expires_at > ? AND u.is_active = 1`,
    )
    .get(hashToken(token), nowIso());
}

export function deleteSession(db, sessionId) {
  db.prepare('DELETE FROM sessions WHERE id = ?').run(sessionId);
}

export function deleteUserSessions(db, userId) {
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
}

export function deleteExpiredSessions(db) {
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso());
}

/** Cookie options as in docs/PLAN.md section 7. Secure whenever the app runs on https. */
export function sessionCookieOptions(config) {
  return {
    httpOnly: true,
    secure: config.appUrl.startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    maxAge: config.sessionDays * 24 * 60 * 60 * 1000,
  };
}

/** Read one cookie from the Cookie header (no extra dependency needed for a single value). */
export function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      try {
        return decodeURIComponent(part.slice(index + 1).trim());
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}
