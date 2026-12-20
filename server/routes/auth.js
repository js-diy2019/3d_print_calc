import { Router } from 'express';
import { z } from 'zod';
import { HttpError } from '../httpError.js';
import { parse } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';
import { verifyPassword, MAX_PASSWORD_LENGTH } from '../auth/passwords.js';
import {
  SESSION_COOKIE,
  createSession,
  deleteExpiredSessions,
  deleteSession,
  sessionCookieOptions,
} from '../auth/sessions.js';
import { findUserByEmail, toPublicUser } from '../auth/users.js';

const loginSchema = z.object({
  email: z.string().trim().min(1).max(254),
  password: z.string().min(1).max(MAX_PASSWORD_LENGTH),
});

/** Log a user in: create the session and set the cookie. Shared with invite acceptance. */
export function startSession(req, res, userId) {
  const { db, config } = req.app.locals;
  const { token } = createSession(db, userId, {
    days: config.sessionDays,
    userAgent: req.get('user-agent'),
  });
  db.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(
    new Date().toISOString(),
    userId,
  );
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions(config));
}

export function authRouter({ rateLimiter }) {
  const router = Router();

  router.post('/login', rateLimiter, async (req, res) => {
    const { db } = req.app.locals;
    const { email, password } = parse(loginSchema, req.body);

    const user = findUserByEmail(db, email);
    const valid = await verifyPassword(user?.password_hash, password);
    // Same answer for unknown email, wrong password and deactivated account
    if (!user || !valid || user.is_active !== 1) {
      throw new HttpError(401, 'invalid_credentials');
    }

    deleteExpiredSessions(db);
    startSession(req, res, user.id);
    res.json({ user: toPublicUser(user) });
  });

  router.post('/logout', (req, res) => {
    const { db, config } = req.app.locals;
    if (req.user) deleteSession(db, req.user.session_id);
    const options = sessionCookieOptions(config);
    delete options.maxAge; // clearCookie sets its own expiry
    res.clearCookie(SESSION_COOKIE, options);
    res.status(204).end();
  });

  router.get('/me', requireAuth, (req, res) => {
    res.json({ user: toPublicUser(req.user) });
  });

  return router;
}
