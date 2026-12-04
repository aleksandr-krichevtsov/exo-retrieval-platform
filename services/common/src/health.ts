import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { DataSource } from 'typeorm';
import { Public } from './auth';

/** Extra readiness checks a service registers, e.g. its connection to the message broker. */
export const readinessChecks = new Map<string, () => boolean>();

/**
 * Liveness: the process runs. Readiness: the process can serve requests (its database answers) and its other
 * dependencies registered in `readinessChecks` are up.
 */
@ApiExcludeController()
@Controller('health')
export class HealthController {
  constructor(private readonly db: DataSource) {}

  @Public()
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  async ready() {
    const report: Record<string, string> = { status: 'ok', database: 'ok' };
    try {
      await this.db.query('SELECT 1');
    } catch {
      report.database = 'down';
    }
    for (const [name, check] of readinessChecks) report[name] = check() ? 'ok' : 'down';
    if (Object.entries(report).some(([k, v]) => k !== 'status' && v !== 'ok')) {
      throw new ServiceUnavailableException({ ...report, status: 'unavailable' });
    }
    return report;
  }
}
