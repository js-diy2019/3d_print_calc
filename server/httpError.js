/** Error with an HTTP status and a machine-readable code, turned into JSON by errorHandler. */
export class HttpError extends Error {
  constructor(status, code, extra = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const notFound = () => new HttpError(404, 'not_found');
