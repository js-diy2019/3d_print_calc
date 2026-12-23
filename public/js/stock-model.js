// Which spools a finished job can be deducted from. Pure functions, tested in test/stock.test.js.
import { planConsumption, roundGrams } from '/shared/calc.js';

/**
 * One group per filament the job needs. What the job has already taken from a spool counts as
 * available, because choosing again replaces the earlier deduction.
 * @param {{ stock: { needed: object[], consumed: object[] } }} job
 * @param {object[]} spools  in suggested order (opened ones first), as the API returns them
 * @returns {{ filamentId: number, grams: number, spools: object[], suggested: number[] }[]}
 *   suggested: ids of the spools chosen before, else of the first ones that cover the amount
 */
export function spoolGroups({ stock }, spools) {
  const own = new Map();
  for (const c of stock.consumed) own.set(c.spoolId, (own.get(c.spoolId) ?? 0) + c.grams);
  return stock.needed.map(({ filamentId, grams }) => {
    const available = spools
      .filter((s) => s.filamentId === filamentId)
      .map((s) => ({ ...s, remainingG: roundGrams(s.remainingG + (own.get(s.id) ?? 0)) }))
      .filter((s) => s.remainingG > 0);
    const suggested =
      own.size > 0
        ? available.filter((s) => own.has(s.id)).map((s) => s.id)
        : planConsumption(grams, available).items.map((item) => item.spoolId);
    return { filamentId, grams, spools: available, suggested };
  });
}
