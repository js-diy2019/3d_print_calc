import { Router } from 'express';
import { z } from 'zod';
import { parse, optionalText } from '../validate.js';
import { requireAuth } from '../middleware/auth.js';
import { ROUNDING_RULES } from '../../shared/calc.js';

const cents = z.number().int().min(0).max(100_000_000);

export const settingsSchema = z.object({
  electricityCtPerKwh: z.number().min(0).max(10_000),
  laborCtPerHour: cents,
  vatRate: z.number().min(0).lt(1),
  smallBusiness: z.boolean(),
  defaultMarkup: z.number().min(0).max(100),
  defaultMarketplaceFee: z.number().min(0).lt(1),
  defaultPackagingCt: cents,
  minPriceCt: cents,
  rounding: z.enum(ROUNDING_RULES),
  materialWaste: z.number().min(0).max(1),
  lowStockG: z.number().int().min(0).max(1_000_000),
  companyName: optionalText(200),
  companyAddress: optionalText(1000),
  quoteFooter: optionalText(2000),
});

export function toSettings(row) {
  return {
    currency: row.currency,
    electricityCtPerKwh: row.electricity_ct_per_kwh,
    laborCtPerHour: row.labor_ct_per_hour,
    vatRate: row.vat_rate,
    smallBusiness: row.small_business === 1,
    defaultMarkup: row.default_markup,
    defaultMarketplaceFee: row.default_marketplace_fee,
    defaultPackagingCt: row.default_packaging_ct,
    minPriceCt: row.min_price_ct,
    rounding: row.rounding,
    materialWaste: row.material_waste,
    lowStockG: row.low_stock_g,
    companyName: row.company_name,
    companyAddress: row.company_address,
    quoteFooter: row.quote_footer,
    updatedAt: row.updated_at,
  };
}

/** The user's settings row; created with defaults if it is missing. */
function loadSettings(db, userId) {
  db.prepare('INSERT OR IGNORE INTO settings (user_id) VALUES (?)').run(userId);
  return db.prepare('SELECT * FROM settings WHERE user_id = ?').get(userId);
}

export function settingsRouter() {
  const router = Router();
  router.use(requireAuth);

  router.get('/', (req, res) => {
    res.json({ settings: toSettings(loadSettings(req.app.locals.db, req.user.id)) });
  });

  router.put('/', (req, res) => {
    const { db } = req.app.locals;
    const s = parse(settingsSchema, req.body);
    loadSettings(db, req.user.id);
    db.prepare(
      `UPDATE settings SET electricity_ct_per_kwh = ?, labor_ct_per_hour = ?, vat_rate = ?,
         small_business = ?, default_markup = ?, default_marketplace_fee = ?,
         default_packaging_ct = ?, min_price_ct = ?, rounding = ?, material_waste = ?,
         low_stock_g = ?, company_name = ?, company_address = ?, quote_footer = ?, updated_at = ?
       WHERE user_id = ?`,
    ).run(
      s.electricityCtPerKwh,
      s.laborCtPerHour,
      s.vatRate,
      s.smallBusiness ? 1 : 0,
      s.defaultMarkup,
      s.defaultMarketplaceFee,
      s.defaultPackagingCt,
      s.minPriceCt,
      s.rounding,
      s.materialWaste,
      s.lowStockG,
      s.companyName,
      s.companyAddress,
      s.quoteFooter,
      new Date().toISOString(),
      req.user.id,
    );
    res.json({ settings: toSettings(loadSettings(db, req.user.id)) });
  });

  return router;
}
