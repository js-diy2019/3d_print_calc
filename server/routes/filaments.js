import { Router } from 'express';
import { z } from 'zod';
import { HttpError, notFound } from '../httpError.js';
import { parse, parseId, optionalText } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';

export const MATERIALS = ['PLA', 'PETG', 'ASA', 'ABS', 'TPU', 'PA', 'PC', 'other'];

export const filamentSchema = z.object({
  name: z.string().trim().min(1).max(100),
  brand: optionalText(100),
  material: z.enum(MATERIALS),
  color: optionalText(50),
  colorHex: z
    .string()
    .regex(/^#[0-9a-f]{6}$/i)
    .nullish()
    .transform((v) => v?.toUpperCase() ?? null),
  spoolPriceCt: z.number().int().min(0).max(10_000_000),
  spoolWeightG: z.number().int().min(1).max(100_000),
  densityGCm3: z
    .number()
    .gt(0)
    .max(30)
    .nullish()
    .transform((v) => v ?? null),
  notes: optionalText(2000),
  archived: z.boolean().default(false),
});

export function toFilament(row) {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    material: row.material,
    color: row.color,
    colorHex: row.color_hex,
    spoolPriceCt: row.spool_price_ct,
    spoolWeightG: row.spool_weight_g,
    densityGCm3: row.density_g_cm3,
    notes: row.notes,
    archived: row.archived === 1,
    // null: no spools recorded, the stock of this filament is not tracked
    stockG: row.stock_g,
    // without the ones marked as empty
    spoolCount: row.spool_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const SELECT_WITH_STOCK = `
  SELECT f.*,
    (SELECT ROUND(COALESCE(SUM(m.grams), 0), 2)
       FROM spools s LEFT JOIN spool_movements m ON m.spool_id = s.id AND m.user_id = s.user_id
      WHERE s.filament_id = f.id AND s.user_id = f.user_id HAVING COUNT(s.id) > 0) AS stock_g,
    (SELECT COUNT(*) FROM spools s
      WHERE s.filament_id = f.id AND s.user_id = f.user_id AND s.emptied_at IS NULL) AS spool_count
  FROM filaments f`;

/** Every query filters by the session user's id (hard rule 1). */
function findFilament(db, userId, id) {
  return db.prepare(`${SELECT_WITH_STOCK} WHERE f.id = ? AND f.user_id = ?`).get(id, userId);
}

function values(f) {
  return [
    f.name,
    f.brand,
    f.material,
    f.color,
    f.colorHex,
    f.spoolPriceCt,
    f.spoolWeightG,
    f.densityGCm3,
    f.notes,
    f.archived ? 1 : 0,
  ];
}

export function filamentsRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    const rows = req.app.locals.db
      .prepare(
        `${SELECT_WITH_STOCK} WHERE f.user_id = ?
          ORDER BY f.archived, f.material, f.name COLLATE NOCASE, f.id`,
      )
      .all(req.user.id);
    res.json({ filaments: rows.map(toFilament) });
  });

  router.post('/', (req, res) => {
    const { db } = req.app.locals;
    const data = parse(filamentSchema, req.body);
    const id = db
      .prepare(
        `INSERT INTO filaments (user_id, name, brand, material, color, color_hex,
           spool_price_ct, spool_weight_g, density_g_cm3, notes, archived)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(req.user.id, ...values(data)).lastInsertRowid;
    res.status(201).json({ filament: toFilament(findFilament(db, req.user.id, id)) });
  });

  router.get('/:id', (req, res) => {
    const filament = findFilament(req.app.locals.db, req.user.id, parseId(req.params.id));
    if (!filament) throw notFound();
    res.json({ filament: toFilament(filament) });
  });

  router.put('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findFilament(db, req.user.id, id)) throw notFound();
    const data = parse(filamentSchema, req.body);
    db.prepare(
      `UPDATE filaments SET name = ?, brand = ?, material = ?, color = ?, color_hex = ?,
         spool_price_ct = ?, spool_weight_g = ?, density_g_cm3 = ?, notes = ?, archived = ?, updated_at = ?
       WHERE id = ? AND user_id = ?`,
    ).run(...values(data), new Date().toISOString(), id, req.user.id);
    res.json({ filament: toFilament(findFilament(db, req.user.id, id)) });
  });

  // Filaments used in jobs can only be archived, so old jobs keep their reference
  router.delete('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findFilament(db, req.user.id, id)) throw notFound();
    const used = db
      .prepare(
        `SELECT 1 FROM job_filaments jf JOIN jobs j ON j.id = jf.job_id
          WHERE jf.filament_id = ? AND j.user_id = ? LIMIT 1`,
      )
      .get(id, req.user.id);
    if (used) throw new HttpError(409, 'in_use');
    db.prepare('DELETE FROM filaments WHERE id = ? AND user_id = ?').run(id, req.user.id);
    res.status(204).end();
  });

  return router;
}
