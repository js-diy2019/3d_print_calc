import { Router } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from '../httpError.js';
import { parse, parseId, optionalText } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';
import { findSpool, listSpools } from '../spools.js';
import { roundGrams } from '../../shared/calc.js';

// Every query filters by the session user's id (hard rule 1).

const grams = z.number().min(0).max(100_000).transform(roundGrams);
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);

const editSchema = z.object({
  label: optionalText(100),
  opened: z.boolean().default(false),
});
const newSchema = editSchema.extend({
  filamentId: id,
  weightG: grams.refine((value) => value > 0),
});
const correctionSchema = z.object({ remainingG: grams, note: optionalText(200) });
const listSchema = z.object({ filamentId: z.coerce.number().pipe(id).optional() });

function addMovement(db, userId, spoolId, kind, amount, note = null) {
  db.prepare(
    'INSERT INTO spool_movements (user_id, spool_id, kind, grams, note) VALUES (?, ?, ?, ?, ?)',
  ).run(userId, spoolId, kind, amount, note);
}

/** Set the remaining weight by adding the difference as a correction. */
function correct(db, userId, spool, remainingG, { note = null, empty = false } = {}) {
  db.transaction(() => {
    const difference = roundGrams(remainingG - spool.remainingG);
    if (difference !== 0) addMovement(db, userId, spool.id, 'corrected', difference, note);
    const now = new Date().toISOString();
    db.prepare('UPDATE spools SET emptied_at = ?, updated_at = ? WHERE id = ? AND user_id = ?').run(
      empty ? (spool.emptiedAt ?? now) : null,
      now,
      spool.id,
      userId,
    );
  })();
}

export function spoolsRouter() {
  const router = Router();
  router.use(requireAuth);

  /** The user's spool from the route parameter, or 404. */
  const load = (req) => {
    const spool = findSpool(req.app.locals.db, req.user.id, parseId(req.params.id));
    if (!spool) throw notFound();
    return spool;
  };
  const send = (req, res, spoolId, status = 200) =>
    res.status(status).json({ spool: findSpool(req.app.locals.db, req.user.id, spoolId) });

  router.get('/', (req, res) => {
    const { filamentId } = parse(listSchema, req.query);
    res.json({ spools: listSpools(req.app.locals.db, req.user.id, filamentId) });
  });

  router.post('/', (req, res) => {
    const { db } = req.app.locals;
    const userId = req.user.id;
    const data = parse(newSchema, req.body);
    const filament = db
      .prepare('SELECT 1 FROM filaments WHERE id = ? AND user_id = ?')
      .get(data.filamentId, userId);
    if (!filament) {
      throw new HttpError(400, 'validation_failed', {
        fields: [{ field: 'filamentId', code: 'not_found' }],
      });
    }
    const spoolId = db.transaction(() => {
      const number = db
        .prepare(
          `SELECT COALESCE(MAX(number), 0) + 1 FROM spools WHERE filament_id = ? AND user_id = ?`,
        )
        .pluck()
        .get(data.filamentId, userId);
      const newId = db
        .prepare(
          'INSERT INTO spools (user_id, filament_id, number, label, opened) VALUES (?, ?, ?, ?, ?)',
        )
        .run(userId, data.filamentId, number, data.label, data.opened ? 1 : 0).lastInsertRowid;
      addMovement(db, userId, newId, 'added', data.weightG);
      return newId;
    })();
    send(req, res, spoolId, 201);
  });

  router.get('/:id', (req, res) => {
    res.json({ spool: load(req) });
  });

  router.put('/:id', (req, res) => {
    const spool = load(req);
    const data = parse(editSchema, req.body);
    req.app.locals.db
      .prepare(
        'UPDATE spools SET label = ?, opened = ?, updated_at = ? WHERE id = ? AND user_id = ?',
      )
      .run(data.label, data.opened ? 1 : 0, new Date().toISOString(), spool.id, req.user.id);
    send(req, res, spool.id);
  });

  // Only for spools added by mistake: a used spool stays, so the consumption stays traceable
  router.delete('/:id', (req, res) => {
    const { db } = req.app.locals;
    const spool = load(req);
    const used = db
      .prepare(
        `SELECT 1 FROM spool_movements
          WHERE spool_id = ? AND user_id = ? AND kind = 'consumed' LIMIT 1`,
      )
      .get(spool.id, req.user.id);
    if (used) throw new HttpError(409, 'spool_in_use');
    db.prepare('DELETE FROM spools WHERE id = ? AND user_id = ?').run(spool.id, req.user.id);
    res.status(204).end();
  });

  // History, newest first
  router.get('/:id/movements', (req, res) => {
    const spool = load(req);
    const rows = req.app.locals.db
      .prepare(
        `SELECT m.*, j.title AS job_title FROM spool_movements m
           LEFT JOIN jobs j ON j.id = m.job_id AND j.user_id = m.user_id
          WHERE m.spool_id = ? AND m.user_id = ? ORDER BY m.id DESC`,
      )
      .all(spool.id, req.user.id);
    res.json({
      movements: rows.map((row) => ({
        id: row.id,
        kind: row.kind,
        grams: row.grams,
        jobId: row.job_id,
        jobTitle: row.job_title,
        note: row.note,
        createdAt: row.created_at,
      })),
    });
  });

  router.post('/:id/correct', (req, res) => {
    const spool = load(req);
    const { remainingG, note } = parse(correctionSchema, req.body);
    correct(req.app.locals.db, req.user.id, spool, remainingG, { note });
    send(req, res, spool.id);
  });

  router.post('/:id/empty', (req, res) => {
    const spool = load(req);
    correct(req.app.locals.db, req.user.id, spool, 0, { empty: true });
    send(req, res, spool.id);
  });

  return router;
}
