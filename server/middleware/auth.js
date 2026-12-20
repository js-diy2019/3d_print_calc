import { HttpError, notFound } from '../httpError.js';
import { SESSION_COOKIE, findSessionUser, readCookie } from '../auth/sessions.js';

/** Attach `req.user` (or null) from the session cookie. Runs on every API request. */
export function loadUser(db) {
  return (req, _res, next) => {
    req.user = findSessionUser(db, readCookie(req, SESSION_COOKIE)) ?? null;
    next();
  };
}

export function requireAuth(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'unauthenticated'));
  next();
}

/** Non-admins get 404, so admin routes can't be discovered. */
export function requireAdmin(req, _res, next) {
  if (!req.user) return next(new HttpError(401, 'unauthenticated'));
  if (req.user.role !== 'admin') return next(notFound());
  next();
}
