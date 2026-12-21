import { z } from 'zod';
import { HttpError, notFound } from './httpError.js';

/**
 * Validate `data` with a zod schema. Throws a 400 HttpError listing the invalid fields,
 * so the frontend can show a translated message per field.
 */
export function parse(schema, data) {
  const result = schema.safeParse(data ?? {});
  if (!result.success) {
    const fields = result.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      code: issue.code,
    }));
    throw new HttpError(400, 'validation_failed', { fields });
  }
  return result.data;
}

const idSchema = z.coerce.number().int().positive().max(Number.MAX_SAFE_INTEGER);

/** Route parameter → numeric id. Anything invalid is treated like an unknown id (404). */
export function parseId(value) {
  const result = idSchema.safeParse(value);
  if (!result.success) throw notFound();
  return result.data;
}

/** Optional free text: trimmed, empty string → null. */
export const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((value) => (value ? value : null));
