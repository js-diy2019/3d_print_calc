import { Router } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from '../httpError.js';
import { parse } from '../validate.js';
import { hashToken } from '../auth/tokens.js';
import { hashPassword, MIN_PASSWORD_LENGTH, MAX_PASSWORD_LENGTH } from '../auth/passwords.js';
import { findUserByEmail, insertUser, normalizeEmail, toPublicUser } from '../auth/users.js';
import { startSession } from './auth.js';

const acceptSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(MAX_PASSWORD_LENGTH),
  // required only if the invite is not bound to an email address
  email: z.email().max(254).optional(),
});

/** An invite that is unused and not expired, or undefined. */
function findOpenInvite(db, token) {
  return db
    .prepare('SELECT * FROM invites WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?')
    .get(hashToken(token), new Date().toISOString());
}

export function invitesRouter({ rateLimiter }) {
  const router = Router();

  router.get('/:token', (req, res) => {
    const invite = findOpenInvite(req.app.locals.db, req.params.token);
    if (!invite) throw notFound();
    res.json({ email: invite.email, expiresAt: invite.expires_at });
  });

  router.post('/:token/accept', rateLimiter, async (req, res) => {
    const { db } = req.app.locals;
    if (!findOpenInvite(db, req.params.token)) throw notFound();

    const body = parse(acceptSchema, req.body);
    const passwordHash = await hashPassword(body.password);

    // Re-check inside the transaction: the invite may have been used during hashing
    const userId = db.transaction(() => {
      const invite = findOpenInvite(db, req.params.token);
      if (!invite) throw notFound();

      const email = invite.email ? normalizeEmail(invite.email) : body.email;
      if (!email) {
        throw new HttpError(400, 'validation_failed', {
          fields: [{ field: 'email', code: 'invalid_type' }],
        });
      }
      if (findUserByEmail(db, email)) throw new HttpError(409, 'email_taken');

      const id = insertUser(db, { email, displayName: body.displayName, passwordHash });
      db.prepare('UPDATE invites SET used_at = ?, used_by = ? WHERE id = ?').run(
        new Date().toISOString(),
        id,
        invite.id,
      );
      return id;
    })();

    startSession(req, res, userId);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
    res.status(201).json({ user: toPublicUser(user) });
  });

  return router;
}
