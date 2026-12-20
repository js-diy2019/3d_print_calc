import { HttpError } from './httpError.js';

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
