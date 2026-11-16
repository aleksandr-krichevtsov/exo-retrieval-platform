import { LoggerService } from '@nestjs/common';
import { currentCorrelationId } from './context';

type Level = 'debug' | 'info' | 'warn' | 'error';

/**
 * Structured JSON logger: one line per event with time, level, service and correlation ID,
 * so that the logs of all services can be collected and filtered by one request.
 */
export class JsonLogger implements LoggerService {
  constructor(private readonly service: string) {}

  write(level: Level, message: unknown, fields: Record<string, unknown> = {}): void {
    const line = {
      time: new Date().toISOString(),
      level,
      service: this.service,
      correlationId: currentCorrelationId(),
      message: typeof message === 'string' ? message : JSON.stringify(message),
      ...fields,
    };
    const out = level === 'error' || level === 'warn' ? process.stderr : process.stdout;
    out.write(JSON.stringify(line) + '\n');
  }

  log(message: unknown, context?: string): void { this.write('info', message, context ? { context } : {}); }
  error(message: unknown, trace?: string, context?: string): void { this.write('error', message, { trace, context }); }
  warn(message: unknown, context?: string): void { this.write('warn', message, context ? { context } : {}); }
  debug(message: unknown, context?: string): void { this.write('debug', message, context ? { context } : {}); }
  verbose(message: unknown, context?: string): void { this.write('debug', message, context ? { context } : {}); }
}
