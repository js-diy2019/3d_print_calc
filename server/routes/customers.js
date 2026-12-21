import { Router } from 'express';
import { z } from 'zod';
import { notFound } from '../httpError.js';
import { parse, parseId, optionalText } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';

export const customerSchema = z.object({
  name: z.string().trim().min(1).max(200),
  email: z
    .string()
    .trim()
    .max(254)
    .nullish()
    .transform((value) => (value ? value : null))
    .pipe(z.email().nullable()),
  address: optionalText(1000),
  notes: optionalText(2000),
});

export function toCustomer(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    address: row.address,
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Every query filters by the session user's id (hard rule 1). */
export function findCustomer(db, userId, id) {
  return db.prepare('SELECT * FROM customers WHERE id = ? AND user_id = ?').get(id, userId);
}

const values = (c) => [c.name, c.email, c.address, c.notes];

export function customersRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    const rows = req.app.locals.db
      .prepare('SELECT * FROM customers WHERE user_id = ? ORDER BY name COLLATE NOCASE, id')
      .all(req.user.id);
    res.json({ customers: rows.map(toCustomer) });
  });

  router.post('/', (req, res) => {
    const { db } = req.app.locals;
    const data = parse(customerSchema, req.body);
    const id = db
      .prepare(
        'INSERT INTO customers (user_id, name, email, address, notes) VALUES (?, ?, ?, ?, ?)',
      )
      .run(req.user.id, ...values(data)).lastInsertRowid;
    res.status(201).json({ customer: toCustomer(findCustomer(db, req.user.id, id)) });
  });

  router.get('/:id', (req, res) => {
    const customer = findCustomer(req.app.locals.db, req.user.id, parseId(req.params.id));
    if (!customer) throw notFound();
    res.json({ customer: toCustomer(customer) });
  });

  router.put('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findCustomer(db, req.user.id, id)) throw notFound();
    const data = parse(customerSchema, req.body);
    db.prepare(
      `UPDATE customers SET name = ?, email = ?, address = ?, notes = ?, updated_at = ?
        WHERE id = ? AND user_id = ?`,
    ).run(...values(data), new Date().toISOString(), id, req.user.id);
    res.json({ customer: toCustomer(findCustomer(db, req.user.id, id)) });
  });

  // Customers are optional on jobs: deleting one only unlinks it from the jobs
  router.delete('/:id', (req, res) => {
    const { db } = req.app.locals;
    const id = parseId(req.params.id);
    if (!findCustomer(db, req.user.id, id)) throw notFound();
    db.transaction(() => {
      db.prepare('UPDATE jobs SET customer_id = NULL WHERE customer_id = ? AND user_id = ?').run(
        id,
        req.user.id,
      );
      db.prepare('DELETE FROM customers WHERE id = ? AND user_id = ?').run(id, req.user.id);
    })();
    res.status(204).end();
  });

  return router;
}
