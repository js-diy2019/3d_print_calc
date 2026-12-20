/** Unknown API routes → JSON 404 instead of the HTML default. */
export function apiNotFound(_req, res) {
  res.status(404).json({ error: 'not_found' });
}

/** Last middleware: log unexpected errors, never leak details to the client. */
export function errorHandler(err, _req, res, _next) {
  // body-parser errors (invalid JSON, body too large) carry status and type
  const status =
    Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return;

  let code = 'internal_error';
  if (status < 500) {
    if (typeof err.code === 'string' && /^[a-z_]+$/.test(err.code)) code = err.code;
    else if (err.type === 'entity.parse.failed') code = 'invalid_json';
    else if (err.type === 'entity.too.large') code = 'payload_too_large';
    else code = 'bad_request';
  }
  res.status(status).json({ error: code, ...err.extra });
}
