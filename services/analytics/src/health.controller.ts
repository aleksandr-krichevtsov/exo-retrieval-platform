import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { Public } from '@exo/common';
import { AnalyticsService } from './analytics.service';

/**
 * Health checks for the DB-free analytics service.
 * Liveness: the process is alive.
 * Readiness: RabbitMQ consumer is connected (when AMQP_URL is configured); Redis is reported
 * as ok | degraded | disabled because analytics fails open to in-memory processing when Redis drops.
 */
@ApiExcludeController()
@Controller('health')
export class AnalyticsHealthController {
  constructor(private readonly analytics: AnalyticsService) {}

  @Public()
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  @Public()
  @Get('ready')
  ready() {
    const status = this.analytics.healthStatus();
    if (!status.ready) {
      throw new ServiceUnavailableException({
        status: 'unavailable',
        messageBroker: status.messageBroker,
        redis: status.redis,
      });
    }
    return {
      status: 'ok',
      messageBroker: status.messageBroker,
      redis: status.redis,
    };
  }
}
