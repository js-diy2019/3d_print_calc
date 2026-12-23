import { z } from 'zod';
import { optionalText } from '../validate.js';

const cents = z.number().int().min(0).max(100_000_000);
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const minutes = z.number().min(0).max(1_000_000);

export const JOB_STATUSES = ['draft', 'quote', 'order', 'done', 'cancelled'];

/** The calculation inputs of a job (also the body of POST /api/calc). */
export const calcSchema = z.object({
  printerId: id,
  quantity: z.number().int().min(1).max(1_000_000),
  partsPerPlate: z.number().int().min(1).max(10_000),
  printMinutesPerPlate: minutes,
  prepMinutesPerPlate: minutes.default(0),
  postMinutesPerPart: minutes.default(0),
  markup: z.number().min(0).max(100).default(0),
  marketplaceFee: z.number().min(0).lt(1).default(0),
  packagingCtPerPart: cents.default(0),
  discount: z.number().min(0).lt(1).default(0),
  filaments: z
    .array(z.object({ filamentId: id, gramsPerPlate: z.number().min(0).max(1_000_000) }))
    .max(32)
    .default([]),
  extras: z
    .array(
      z.object({
        label: z.string().trim().max(100).default(''),
        quantity: z.number().min(0).max(1_000_000),
        unitPriceCt: cents,
        per: z.enum(['part', 'job']),
      }),
    )
    .max(50)
    .default([]),
});

export const jobSchema = calcSchema.extend({
  title: z.string().trim().min(1).max(200),
  status: z.enum(JOB_STATUSES).default('draft'),
  customerId: id.nullish().transform((value) => value ?? null),
  sourceFileName: optionalText(255),
  // only used with status "done": the spools to deduct from; left out → suggested spools
  spoolIds: z.array(id).max(200).optional(),
  notes: optionalText(5000),
});

export const listQuerySchema = z.object({
  status: z.enum(JOB_STATUSES).optional(),
  q: z.string().trim().max(200).optional(),
});
