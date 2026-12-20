import crypto from 'node:crypto';

/** 32 random bytes, URL-safe. Used for session cookies and invite links. */
export function generateToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Only this hash is stored in the database, never the token itself. */
export function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}
