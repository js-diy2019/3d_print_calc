import { Router } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from '../httpError.js';
import { parse } from '../validate.js';
import { requireAdmin } from '../middleware/auth.js';
import { generateToken, hashToken } from '../auth/tokens.js';
import { deleteUserSessions } from '../auth/sessions.js';
import { normalizeEmail, toPublicUser } from '../auth/users.js';

export const INVITE_DAYS = 7;

const createInviteSchema = z.object({
  email: z.email().max(254).optional(),
});

const updateUserSchema = z.object({
  isActive: z.boolean(),
});

const idSchema = z.coerce.number().int().positive();

function parseId(value) {
  const result = idSchema.safeParse(value);
  if (!result.success) throw notFound();
  return result.data;
}

function inviteStatus(row, now) {
  if (row.used_at) return 'used';
  if (row.expires_at <= now) return 'expired';
  return 'open';
}

function toPublicInvite(row, now) {
  return {
    id: row.id,
    email: row.email,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    usedAt: row.used_at,
    usedBy: row.used_by_email ?? null,
    status: inviteStatus(row, now),
  };
}

export function adminRouter() {
  const router = Router();
  router.use(requireAdmin);

  router.get('/invites', (req, res) => {
    const rows = req.app.locals.db
      .prepare(
        `SELECT i.*, u.email AS used_by_email
           FROM invites i LEFT JOIN users u ON u.id = i.used_by
          ORDER BY i.created_at DESC, i.id DESC
          LIMIT 200`,
      )
      .all();
    const now = new Date().toISOString();
    res.json({ invites: rows.map((row) => toPublicInvite(row, now)) });
  });

  router.post('/invites', (req, res) => {
    const { db, config } = req.app.locals;
    const { email } = parse(createInviteSchema, req.body);
    const token = generateToken();
    const expiresAt = new Date(Date.now() + INVITE_DAYS * 24 * 60 * 60 * 1000).toISOString();

    const id = db
      .prepare(
        'INSERT INTO invites (token_hash, email, created_by, expires_at) VALUES (?, ?, ?, ?)',
      )
      .run(
        hashToken(token),
        email ? normalizeEmail(email) : null,
        req.user.id,
        expiresAt,
      ).lastInsertRowid;

    // The link is shown only once: the token itself is not stored
    res.status(201).json({
      id: Number(id),
      email: email ? normalizeEmail(email) : null,
      expiresAt,
      url: `${config.appUrl}/#/invite/${token}`,
    });
  });

  // Revoking deletes an unused invite; used invites stay as a record
  router.delete('/invites/:id', (req, res) => {
    const id = parseId(req.params.id);
    const result = req.app.locals.db
      .prepare('DELETE FROM invites WHERE id = ? AND used_at IS NULL')
      .run(id);
    if (result.changes === 0) throw notFound();
    res.status(204).end();
  });

  router.get('/users', (req, res) => {
    const rows = req.app.locals.db
      .prepare(
        `SELECT id, email, display_name, role, is_active, created_at, last_login_at
           FROM users ORDER BY created_at, id`,
      )
      .all();
    res.json({ users: rows.map(toPublicUser) });
  });

  router.patch('/users/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    const { isActive } = parse(updateUserSchema, req.body);

    if (id === req.user.id && !isActive) throw new HttpError(409, 'cannot_deactivate_self');

    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
    if (!user) throw notFound();

    db.transaction(() => {
      db.prepare('UPDATE users SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, id);
      if (!isActive) deleteUserSessions(db, id);
    })();

    res.json({ user: toPublicUser({ ...user, is_active: isActive ? 1 : 0 }) });
  });

  return router;
}
