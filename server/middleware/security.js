import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';
import { HttpError } from '../httpError.js';

/** Security headers with a strict Content Security Policy: no external or inline scripts. */
export function securityHeaders() {
  return helmet({
    contentSecurityPolicy: {
      useDefaults: false,
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'blob:'],
        fontSrc: ["'self'"],
        connectSrc: ["'self'"],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        baseUri: ["'self'"],
        formAction: ["'self'"],
        frameAncestors: ["'none'"],
      },
    },
  });
}

const STATE_CHANGING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * CSRF protection (docs/PLAN.md section 7): state-changing API requests need
 * `Content-Type: application/json` and an `Origin` header equal to APP_URL's origin.
 * Cross-site forms can send neither.
 */
export function originCheck(config) {
  const allowedOrigin = new URL(config.appUrl).origin;
  return (req, _res, next) => {
    if (!STATE_CHANGING.has(req.method)) return next();
    if (req.get('origin') !== allowedOrigin) {
      return next(new HttpError(403, 'origin_not_allowed'));
    }
    if (!req.is('application/json')) {
      return next(new HttpError(415, 'json_required'));
    }
    next();
  };
}

/** Limit for login and invite acceptance: `max` attempts per `windowMinutes` per IP. */
export function authRateLimit({ max = 10, windowMinutes = 15 } = {}) {
  return rateLimit({
    windowMs: windowMinutes * 60 * 1000,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    handler: (_req, _res, next) => next(new HttpError(429, 'too_many_attempts')),
  });
}
