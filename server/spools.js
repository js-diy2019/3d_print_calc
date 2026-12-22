// Database access for spools. Every query filters by the session user's id (hard rule 1).

const SELECT = `
  SELECT s.*, ROUND(COALESCE(SUM(m.grams), 0), 2) AS remaining_g,
         (s.opened = 1 OR COALESCE(SUM(m.kind = 'consumed'), 0) > 0) AS is_open
    FROM spools s
    LEFT JOIN spool_movements m ON m.spool_id = s.id AND m.user_id = s.user_id`;

function toSpool(row) {
  return {
    id: row.id,
    filamentId: row.filament_id,
    number: row.number,
    label: row.label,
    remainingG: row.remaining_g,
    opened: row.is_open === 1,
    empty: row.emptied_at !== null,
    emptiedAt: row.emptied_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function findSpool(db, userId, id) {
  const row = db
    .prepare(`${SELECT} WHERE s.id = ? AND s.user_id = ? GROUP BY s.id`)
    .get(id, userId);
  return row ? toSpool(row) : null;
}

/** Spools in the order they should be used up: opened ones first, then the oldest. */
export function listSpools(db, userId, filamentId = null) {
  return db
    .prepare(
      `${SELECT} WHERE s.user_id = ? AND (? IS NULL OR s.filament_id = ?)
       GROUP BY s.id ORDER BY s.filament_id, is_open DESC, s.number`,
    )
    .all(userId, filamentId, filamentId)
    .map(toSpool);
}

/** A spool marked as empty that got filament back (a job was undone) is in use again. */
export function reopenRefilled(db, userId) {
  db.prepare(
    `UPDATE spools SET emptied_at = NULL
      WHERE user_id = ? AND emptied_at IS NOT NULL
        AND (SELECT ROUND(SUM(m.grams), 2) FROM spool_movements m
              WHERE m.spool_id = spools.id AND m.user_id = spools.user_id) > 0`,
  ).run(userId);
}
