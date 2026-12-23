// Filament stock of jobs: a job with status "done" has "consumed" movements on the spools it
// was printed from. Call the writing functions inside a transaction.
// Every query filters by the session user's id (hard rule 1).
import { HttpError } from '../httpError.js';
import { listSpools, reopenRefilled } from '../spools.js';
import { materialConsumption, planConsumption, roundGrams } from '../../shared/calc.js';

/** What the job needs, from its stored result and frozen material waste. */
function neededFor(row) {
  return materialConsumption(
    JSON.parse(row.result_json),
    JSON.parse(row.snapshot_json).settings.materialWaste,
  );
}

function consumedBy(db, userId, jobId) {
  return db
    .prepare(
      `SELECT m.id, m.spool_id, -m.grams AS grams, s.filament_id, s.number, s.label
         FROM spool_movements m JOIN spools s ON s.id = m.spool_id AND s.user_id = m.user_id
        WHERE m.job_id = ? AND m.user_id = ? AND m.kind = 'consumed' ORDER BY m.id`,
    )
    .all(jobId, userId);
}

function removeMovements(db, userId, movements) {
  const remove = db.prepare('DELETE FROM spool_movements WHERE id = ? AND user_id = ?');
  for (const movement of movements) remove.run(movement.id, userId);
}

function consume(db, userId, jobId, grams, spools) {
  const insert = db.prepare(
    `INSERT INTO spool_movements (user_id, spool_id, job_id, kind, grams)
     VALUES (?, ?, ?, 'consumed', ?)`,
  );
  for (const item of planConsumption(grams, spools).items) {
    insert.run(userId, item.spoolId, jobId, -item.grams);
  }
}

/** Undo the deduction of a job. */
export function returnJob(db, userId, jobId) {
  removeMovements(db, userId, consumedBy(db, userId, jobId));
  reopenRefilled(db, userId);
}

/**
 * Deduct a job from the chosen spools, replacing an earlier deduction of the same job.
 * Without `spoolIds` all spools are used in the suggested order (opened ones first).
 */
export function deductJob(db, userId, row, spoolIds) {
  removeMovements(db, userId, consumedBy(db, userId, row.id));
  const needed = neededFor(row);
  const spools = listSpools(db, userId);
  spoolIds?.forEach((id, index) => {
    const spool = spools.find((s) => s.id === id);
    if (!spool || !needed.some((n) => n.filamentId === spool.filamentId)) {
      throw new HttpError(400, 'validation_failed', {
        fields: [{ field: `spoolIds.${index}`, code: 'not_found' }],
      });
    }
  });
  const usable = spoolIds ? spools.filter((s) => spoolIds.includes(s.id)) : spools;
  for (const { filamentId, grams } of needed) {
    const own = usable.filter((s) => s.filamentId === filamentId);
    consume(db, userId, row.id, grams, own);
  }
  reopenRefilled(db, userId);
}

/**
 * Follow the changes of a job that was done before and after an edit. Filaments whose amount
 * is unchanged keep their movements. More filament comes from the same spools first, the rest
 * from the next one. Nothing is deducted for a job (or a filament of it) that has no
 * movements: it was done before the inventory existed, or the user chose no spool.
 */
export function resyncJob(db, userId, before, after) {
  const movements = consumedBy(db, userId, before.id);
  if (movements.length === 0) return;
  const old = new Map(neededFor(before).map((n) => [n.filamentId, n.grams]));
  const needed = new Map(neededFor(after).map((n) => [n.filamentId, n.grams]));
  for (const filamentId of new Set([...old.keys(), ...needed.keys()])) {
    const grams = needed.get(filamentId) ?? 0;
    if (old.get(filamentId) === grams) continue;
    const own = movements.filter((m) => m.filament_id === filamentId);
    if (old.has(filamentId) && own.length === 0) continue;
    removeMovements(db, userId, own);
    const used = new Set(own.map((m) => m.spool_id));
    const spools = listSpools(db, userId, filamentId);
    consume(db, userId, after.id, grams, [
      ...spools.filter((s) => used.has(s.id)),
      ...spools.filter((s) => !used.has(s.id)),
    ]);
  }
  reopenRefilled(db, userId);
}

/** Needed and deducted filament of a job, for the API. */
export function jobStock(db, userId, row) {
  return {
    needed: neededFor(row),
    consumed: consumedBy(db, userId, row.id).map((m) => ({
      spoolId: m.spool_id,
      filamentId: m.filament_id,
      number: m.number,
      label: m.label,
      grams: roundGrams(m.grams),
    })),
  };
}
