import { Router } from 'express';
import { parse } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';
import { calcSchema } from '../jobs/schema.js';
import { currentPrices, calculate } from '../jobs/pricing.js';

/** POST /api/calc: calculate with the user's current prices, without saving. */
export function calcRouter() {
  const router = Router();
  router.use(requireAuth);
  router.post('/', (req, res) => {
    const data = parse(calcSchema, req.body);
    const snapshot = currentPrices(req.app.locals.db, req.user.id, data);
    res.json({ result: calculate(data, snapshot), snapshot });
  });
  return router;
}
