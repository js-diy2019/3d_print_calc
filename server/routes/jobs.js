import { Router } from 'express';
import { HttpError, notFound } from '../httpError.js';
import { parse, parseId } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';
import { jobSchema, listQuerySchema } from '../jobs/schema.js';
import { currentPrices, mergeSnapshot, pricesChanged, calculate } from '../jobs/pricing.js';
import { jobsToCsv } from '../jobs/csv.js';
import { deductJob, resyncJob, returnJob, jobStock } from '../jobs/stock.js';
import { findCustomer, toCustomer } from './customers.js';

// Every query filters by the session user's id (hard rule 1). job_filaments and job_extras
// have no user_id: they are only read or written for a job that was found with that filter.

function findJob(db, userId, id) {
  return db
    .prepare(
      `SELECT j.*, c.name AS customer_name FROM jobs j
         LEFT JOIN customers c ON c.id = j.customer_id AND c.user_id = j.user_id
        WHERE j.id = ? AND j.user_id = ?`,
    )
    .get(id, userId);
}

function jobRows(db, jobId) {
  return {
    filaments: db
      .prepare(
        'SELECT filament_id, grams_per_plate FROM job_filaments WHERE job_id = ? ORDER BY id',
      )
      .all(jobId)
      .map((r) => ({ filamentId: r.filament_id, gramsPerPlate: r.grams_per_plate })),
    extras: db
      .prepare(
        'SELECT label, quantity, unit_price_ct, per FROM job_extras WHERE job_id = ? ORDER BY id',
      )
      .all(jobId)
      .map((r) => ({
        label: r.label,
        quantity: r.quantity,
        unitPriceCt: r.unit_price_ct,
        per: r.per,
      })),
  };
}

function toSummary(row) {
  const result = JSON.parse(row.result_json);
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    customerId: row.customer_id,
    customerName: row.customer_name ?? null,
    quantity: row.quantity,
    netCt: result.netCt,
    grossCt: result.grossCt,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Job values as validated by jobSchema (used to recalculate or duplicate a stored job). */
function storedValues(db, row) {
  return {
    title: row.title,
    status: row.status,
    customerId: row.customer_id,
    printerId: row.printer_id,
    quantity: row.quantity,
    partsPerPlate: row.parts_per_plate,
    printMinutesPerPlate: row.print_minutes_per_plate,
    prepMinutesPerPlate: row.prep_minutes_per_plate,
    postMinutesPerPart: row.post_minutes_per_part,
    markup: row.markup,
    marketplaceFee: row.marketplace_fee,
    packagingCtPerPart: row.packaging_ct_per_part,
    discount: row.discount,
    sourceFileName: row.source_file_name,
    notes: row.notes,
    ...jobRows(db, row.id),
  };
}

function toJob(db, userId, row) {
  const values = storedValues(db, row);
  const snapshot = JSON.parse(row.snapshot_json);
  const customer = row.customer_id ? findCustomer(db, userId, row.customer_id) : null;
  return {
    id: row.id,
    ...values,
    customer: customer ? toCustomer(customer) : null,
    snapshot,
    result: JSON.parse(row.result_json),
    stock: jobStock(db, userId, row),
    // the printer/filaments can be archived, but not deleted while a job uses them
    pricesChanged: pricesChanged(snapshot, currentPrices(db, userId, values)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function checkCustomer(db, userId, customerId) {
  if (customerId !== null && !findCustomer(db, userId, customerId)) {
    throw new HttpError(400, 'validation_failed', {
      fields: [{ field: 'customerId', code: 'not_found' }],
    });
  }
}

const COLUMN_NAMES = [
  'customer_id',
  'title',
  'status',
  'printer_id',
  'quantity',
  'parts_per_plate',
  'print_minutes_per_plate',
  'prep_minutes_per_plate',
  'post_minutes_per_part',
  'markup',
  'marketplace_fee',
  'packaging_ct_per_part',
  'discount',
  'snapshot_json',
  'result_json',
  'source_file_name',
  'notes',
];
const SET_COLUMNS = COLUMN_NAMES.map((name) => `${name} = ?`).join(', ');

function columnValues(data, snapshot, result) {
  return [
    data.customerId,
    data.title,
    data.status,
    data.printerId,
    data.quantity,
    data.partsPerPlate,
    data.printMinutesPerPlate,
    data.prepMinutesPerPlate,
    data.postMinutesPerPart,
    data.markup,
    data.marketplaceFee,
    data.packagingCtPerPart,
    data.discount,
    JSON.stringify(snapshot),
    JSON.stringify(result),
    data.sourceFileName,
    data.notes,
  ];
}

function writeRows(db, jobId, data) {
  db.prepare('DELETE FROM job_filaments WHERE job_id = ?').run(jobId);
  db.prepare('DELETE FROM job_extras WHERE job_id = ?').run(jobId);
  const filament = db.prepare(
    'INSERT INTO job_filaments (job_id, filament_id, grams_per_plate) VALUES (?, ?, ?)',
  );
  for (const row of data.filaments) filament.run(jobId, row.filamentId, row.gramsPerPlate);
  const extra = db.prepare(
    'INSERT INTO job_extras (job_id, label, quantity, unit_price_ct, per) VALUES (?, ?, ?, ?, ?)',
  );
  for (const row of data.extras)
    extra.run(jobId, row.label, row.quantity, row.unitPriceCt, row.per);
}

/** Insert a job with the given snapshot; returns the new id. */
function insertJob(db, userId, data, snapshot) {
  const result = calculate(data, snapshot);
  return db.transaction(() => {
    const id = db
      .prepare(
        `INSERT INTO jobs (user_id, ${COLUMN_NAMES.join(', ')})
         VALUES (?, ${COLUMN_NAMES.map(() => '?').join(', ')})`,
      )
      .run(userId, ...columnValues(data, snapshot, result)).lastInsertRowid;
    writeRows(db, id, data);
    if (data.status === 'done') deductJob(db, userId, findJob(db, userId, id), data.spoolIds);
    return id;
  })();
}

/** Book the filament of an edited job; `before` is the job row as it was. */
function updateStock(db, userId, before, spoolIds) {
  const after = findJob(db, userId, before.id);
  if (after.status !== 'done') {
    if (before.status === 'done') returnJob(db, userId, before.id);
  } else if (before.status !== 'done' || spoolIds) deductJob(db, userId, after, spoolIds);
  else resyncJob(db, userId, before, after);
}

function updateJob(db, userId, id, data, snapshot) {
  const result = calculate(data, snapshot);
  db.transaction(() => {
    db.prepare(`UPDATE jobs SET ${SET_COLUMNS}, updated_at = ? WHERE id = ? AND user_id = ?`).run(
      ...columnValues(data, snapshot, result),
      new Date().toISOString(),
      id,
      userId,
    );
    writeRows(db, id, data);
  })();
}

/** Job summaries with optional status filter and search in title, customer and notes. */
function listJobs(db, userId, query) {
  const { status, q } = parse(listQuerySchema, query);
  const where = ['j.user_id = ?'];
  const params = [userId];
  if (status) {
    where.push('j.status = ?');
    params.push(status);
  }
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    where.push(
      "(j.title LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR j.notes LIKE ? ESCAPE '\\')",
    );
    params.push(like, like, like);
  }
  return db
    .prepare(
      `SELECT j.*, c.name AS customer_name FROM jobs j
         LEFT JOIN customers c ON c.id = j.customer_id AND c.user_id = j.user_id
        WHERE ${where.join(' AND ')}
        ORDER BY j.updated_at DESC, j.id DESC`,
    )
    .all(...params);
}

export function jobsRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    const rows = listJobs(req.app.locals.db, req.user.id, req.query);
    res.json({ jobs: rows.map(toSummary) });
  });

  // before /:id, so "export.csv" is not taken for an id
  router.get('/export.csv', (req, res) => {
    const rows = listJobs(req.app.locals.db, req.user.id, req.query);
    const jobs = rows.map((row) => ({ ...toSummary(row), result: JSON.parse(row.result_json) }));
    const date = new Date().toISOString().slice(0, 10);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="auftraege-${date}.csv"`);
    res.set('Cache-Control', 'no-store');
    res.send(jobsToCsv(jobs));
  });

  router.post('/', (req, res) => {
    const { db } = req.app.locals;
    const data = parse(jobSchema, req.body);
    checkCustomer(db, req.user.id, data.customerId);
    const id = insertJob(db, req.user.id, data, currentPrices(db, req.user.id, data));
    res.status(201).json({ job: toJob(db, req.user.id, findJob(db, req.user.id, id)) });
  });

  router.get('/:id', (req, res) => {
    const { db } = req.app.locals;
    const row = findJob(db, req.user.id, parseId(req.params.id));
    if (!row) throw notFound();
    res.json({ job: toJob(db, req.user.id, row) });
  });

  // Edits keep the frozen prices; only a printer or filament new to the job gets current prices
  router.put('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    const row = findJob(db, req.user.id, id);
    if (!row) throw notFound();
    const data = parse(jobSchema, req.body);
    checkCustomer(db, req.user.id, data.customerId);
    const snapshot = mergeSnapshot(
      JSON.parse(row.snapshot_json),
      currentPrices(db, req.user.id, data),
    );
    db.transaction(() => {
      updateJob(db, req.user.id, id, data, snapshot);
      updateStock(db, req.user.id, row, data.spoolIds);
    })();
    res.json({ job: toJob(db, req.user.id, findJob(db, req.user.id, id)) });
  });

  router.delete('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findJob(db, req.user.id, id)) throw notFound();
    db.prepare('DELETE FROM jobs WHERE id = ? AND user_id = ?').run(id, req.user.id);
    res.status(204).end();
  });

  // A copy as a new draft, calculated with current prices. Optional body: { title }
  router.post('/:id/duplicate', (req, res) => {
    const { db } = req.app.locals;
    const row = findJob(db, req.user.id, parseId(req.params.id));
    if (!row) throw notFound();
    const { title } = parse(jobSchema.pick({ title: true }).partial(), req.body);
    const data = { ...storedValues(db, row), status: 'draft', title: title ?? row.title };
    const id = insertJob(db, req.user.id, data, currentPrices(db, req.user.id, data));
    res.status(201).json({ job: toJob(db, req.user.id, findJob(db, req.user.id, id)) });
  });

  // Replace the frozen prices with the current ones on purpose (never touches the stock)
  router.post('/:id/recalculate', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    const row = findJob(db, req.user.id, id);
    if (!row) throw notFound();
    const data = storedValues(db, row);
    updateJob(db, req.user.id, id, data, currentPrices(db, req.user.id, data));
    res.json({ job: toJob(db, req.user.id, findJob(db, req.user.id, id)) });
  });

  return router;
}
