import { Router } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from '../httpError.js';
import { parse, parseId, optionalText } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';

const cents = z.number().int().min(0).max(100_000_000);

export const printerSchema = z.object({
  name: z.string().trim().min(1).max(100),
  purchasePriceCt: cents,
  upgradesCt: cents.default(0),
  lifetimeHours: z.number().int().min(1).max(1_000_000),
  avgPowerW: z.number().int().min(0).max(100_000),
  maintenanceCtPerHour: z.number().min(0).max(100_000).default(0),
  failureRate: z.number().min(0).lt(1).default(0),
  notes: optionalText(2000),
  isDefault: z.boolean().default(false),
  archived: z.boolean().default(false),
});

export function toPrinter(row) {
  return {
    id: row.id,
    name: row.name,
    purchasePriceCt: row.purchase_price_ct,
    upgradesCt: row.upgrades_ct,
    lifetimeHours: row.lifetime_hours,
    avgPowerW: row.avg_power_w,
    maintenanceCtPerHour: row.maintenance_ct_per_hour,
    failureRate: row.failure_rate,
    notes: row.notes,
    isDefault: row.is_default === 1,
    archived: row.archived === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every query filters by the session user's id (hard rule 1). */
function findPrinter(db, userId, id) {
  return db.prepare('SELECT * FROM printers WHERE id = ? AND user_id = ?').get(id, userId);
}

function values(p) {
  return [
    p.name,
    p.purchasePriceCt,
    p.upgradesCt,
    p.lifetimeHours,
    p.avgPowerW,
    p.maintenanceCtPerHour,
    p.failureRate,
    p.notes,
    // an archived printer can't be the default
    p.isDefault && !p.archived ? 1 : 0,
    p.archived ? 1 : 0,
  ];
}

function clearDefault(db, userId) {
  db.prepare('UPDATE printers SET is_default = 0 WHERE user_id = ? AND is_default = 1').run(userId);
}

export function printersRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    const rows = req.app.locals.db
      .prepare(
        'SELECT * FROM printers WHERE user_id = ? ORDER BY archived, is_default DESC, name COLLATE NOCASE, id',
      )
      .all(req.user.id);
    res.json({ printers: rows.map(toPrinter) });
  });

  router.post('/', (req, res) => {
    const { db } = req.app.locals;
    const data = parse(printerSchema, req.body);
    const id = db.transaction(() => {
      if (data.isDefault && !data.archived) clearDefault(db, req.user.id);
      return db
        .prepare(
          `INSERT INTO printers (user_id, name, purchase_price_ct, upgrades_ct, lifetime_hours,
             avg_power_w, maintenance_ct_per_hour, failure_rate, notes, is_default, archived)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(req.user.id, ...values(data)).lastInsertRowid;
    })();
    res.status(201).json({ printer: toPrinter(findPrinter(db, req.user.id, id)) });
  });

  router.get('/:id', (req, res) => {
    const printer = findPrinter(req.app.locals.db, req.user.id, parseId(req.params.id));
    if (!printer) throw notFound();
    res.json({ printer: toPrinter(printer) });
  });

  router.put('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findPrinter(db, req.user.id, id)) throw notFound();
    const data = parse(printerSchema, req.body);
    db.transaction(() => {
      if (data.isDefault && !data.archived) clearDefault(db, req.user.id);
      db.prepare(
        `UPDATE printers SET name = ?, purchase_price_ct = ?, upgrades_ct = ?, lifetime_hours = ?,
           avg_power_w = ?, maintenance_ct_per_hour = ?, failure_rate = ?, notes = ?,
           is_default = ?, archived = ?, updated_at = ?
         WHERE id = ? AND user_id = ?`,
      ).run(...values(data), new Date().toISOString(), id, req.user.id);
    })();
    res.json({ printer: toPrinter(findPrinter(db, req.user.id, id)) });
  });

  // Printers used in jobs can only be archived, so old jobs keep their reference
  router.delete('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findPrinter(db, req.user.id, id)) throw notFound();
    const used = db
      .prepare('SELECT 1 FROM jobs WHERE printer_id = ? AND user_id = ? LIMIT 1')
      .get(id, req.user.id);
    if (used) throw new HttpError(409, 'in_use');
    db.prepare('DELETE FROM printers WHERE id = ? AND user_id = ?').run(id, req.user.id);
    res.status(204).end();
  });

  return router;
}
