import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus } from '@nestjs/common';
import { Response } from 'express';
import { QueryFailedError } from 'typeorm';
import { currentCorrelationId } from './context';
import { JsonLogger } from './logger';

/** Shape of every error response of every service. */
export interface ErrorBody {
  statusCode: number;
  error: string;
  message: string | string[];
  correlationId?: string;
}

/** PostgreSQL error codes that are the client's fault, not the server's. */
const PG_CLIENT_ERRORS: Record<string, [number, string]> = {
  '23505': [HttpStatus.CONFLICT, 'The object already exists'],
  '23514': [HttpStatus.UNPROCESSABLE_ENTITY, 'A value breaks a data rule'],
  '23503': [HttpStatus.UNPROCESSABLE_ENTITY, 'A referenced object does not exist'],
  '23000': [HttpStatus.CONFLICT, 'The object cannot be changed in its current state'],
};

/** Global error handling: one format, correct status codes, server errors logged with their stack. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  constructor(private readonly logger: JsonLogger) {}

  catch(exception: unknown, host: ArgumentsHost): void {
    const res = host.switchToHttp().getResponse<Response>();
    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Internal server error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const body = exception.getResponse();
      message =
        typeof body === 'string' ? body : ((body as { message?: string | string[] }).message ?? exception.message);
    } else if (exception instanceof QueryFailedError) {
      const code = (exception as QueryFailedError & { code?: string }).code ?? '';
      const known = PG_CLIENT_ERRORS[code];
      if (known) [status, message] = known;
    }

    if (status >= 500) {
      const err = exception as Error;
      this.logger.write('error', err?.message ?? 'unknown error', { stack: err?.stack, status });
    }
    const body: ErrorBody = {
      statusCode: status,
      error: HttpStatus[status] ?? 'ERROR',
      message,
      correlationId: currentCorrelationId(),
    };
    res.status(status).json(body);
  }
}
