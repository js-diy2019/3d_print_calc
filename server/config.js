import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_PATH: z.string().min(1).default('data/app.sqlite'),
  APP_URL: z.url().optional(),
  SESSION_DAYS: z.coerce.number().int().min(1).max(365).default(30),
});

/**
 * Read and validate configuration from environment variables.
 * Throws an error listing every invalid variable.
 */
export function loadConfig(env = process.env) {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid configuration:\n${details}`);
  }
  const values = parsed.data;

  if (values.NODE_ENV === 'production' && !values.APP_URL) {
    throw new Error('Invalid configuration:\n  APP_URL: required in production');
  }

  return Object.freeze({
    env: values.NODE_ENV,
    isProduction: values.NODE_ENV === 'production',
    port: values.PORT,
    databasePath: values.DATABASE_PATH,
    appUrl: (values.APP_URL ?? `http://localhost:${values.PORT}`).replace(/\/+$/, ''),
    sessionDays: values.SESSION_DAYS,
  });
}
