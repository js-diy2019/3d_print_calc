/** Unknown API routes → JSON 404 instead of the HTML default. */
export function apiNotFound(_req, res) {
  res.status(404).json({ error: 'not_found' });
}

/** Last middleware: log unexpected errors, never leak details to the client. */
export function errorHandler(err, _req, res, _next) {
  const status =
    Number.isInteger(err.status) && err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) console.error(err);
  if (res.headersSent) return;
  res.status(status).json({ error: status >= 500 ? 'internal_error' : err.code || 'bad_request' });
}
