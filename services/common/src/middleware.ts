import { NextFunction, Request, Response } from 'express';
import { CORRELATION_HEADER, correlationIdFrom, requestContext } from './context';
import { JsonLogger } from './logger';

/** Puts the correlation ID into the request context and logs every request with its duration. */
export function requestLogging(logger: JsonLogger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const correlationId = correlationIdFrom(req.headers[CORRELATION_HEADER]);
    res.setHeader(CORRELATION_HEADER, correlationId);
    const started = process.hrtime.bigint();
    requestContext.run({ correlationId, authorization: req.headers.authorization }, () => {
      res.on('finish', () => {
        if (req.path.startsWith('/health')) return;
        const ms = Number(process.hrtime.bigint() - started) / 1e6;
        logger.write(res.statusCode >= 500 ? 'error' : 'info', 'request', {
          method: req.method,
          path: req.originalUrl,
          status: res.statusCode,
          durationMs: Math.round(ms),
        });
      });
      next();
    });
  };
}
