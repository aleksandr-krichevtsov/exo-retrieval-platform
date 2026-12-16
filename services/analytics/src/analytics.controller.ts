import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Res,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Response } from 'express';
import { AuthUser, CurrentUser, InternalOnly, Roles } from '@exo/common';
import { AnalyticsService } from './analytics.service';
import {
  ANALYTICS_EVENT_TYPES,
  AnalyticsEventType,
  AnalyticsFilter,
  ReliabilityFilter,
  WINDOW_CONFIG,
  WindowKey,
} from './types';

export class AnalyticsQueryDto {
  @IsOptional()
  @IsIn(Object.keys(WINDOW_CONFIG))
  window?: WindowKey;

  @IsOptional()
  @IsUUID()
  modelVersionId?: string;

  @IsOptional()
  @IsIn([...ANALYTICS_EVENT_TYPES])
  eventType?: AnalyticsEventType;

  @IsOptional()
  @IsIn(['all', 'inDistribution', 'oodFlagged', 'failed'])
  reliability?: ReliabilityFilter;
}

export class TrainingEpochDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  runId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  modelId!: string;

  @IsInt()
  @Min(1)
  epoch!: number;

  @IsInt()
  @Min(1)
  totalEpochs!: number;

  @IsNumber()
  trainNll!: number;

  @IsNumber()
  valNll!: number;

  @IsNumber()
  bestValNll!: number;

  @IsNumber()
  @Min(0)
  epochDurationMs!: number;

  @IsISO8601()
  reportedAt!: string;
}

function toFilter(q: AnalyticsQueryDto): AnalyticsFilter {
  return {
    window: q.window ?? '5m',
    ...(q.modelVersionId ? { modelVersionId: q.modelVersionId } : {}),
    ...(q.eventType ? { eventType: q.eventType } : {}),
    reliability: q.reliability ?? 'all',
  };
}

@ApiTags('analytics')
@ApiBearerAuth()
@Controller()
export class AnalyticsController {
  constructor(private readonly service: AnalyticsService) {}

  @Get('v1/snapshot')
  @ApiOperation({
    summary: 'Current sliding-window analytics snapshot (anonymized)',
    description:
      'Returns live queue depth, in-flight jobs, sliding-window aggregates (1m/5m/15m), bucketed time series, per-model breakdown, real ML training progress, and recent PII-anonymized events. Staff roles (curator, admin) also receive operational diagnostics.',
  })
  @ApiQuery({ name: 'window', required: false, enum: ['1m', '5m', '15m'] })
  @ApiQuery({ name: 'modelVersionId', required: false, type: String })
  @ApiQuery({ name: 'eventType', required: false, enum: [...ANALYTICS_EVENT_TYPES] })
  @ApiQuery({ name: 'reliability', required: false, enum: ['all', 'inDistribution', 'oodFlagged', 'failed'] })
  snapshot(@Query() query: AnalyticsQueryDto, @CurrentUser() user: AuthUser) {
    return this.service.snapshot(toFilter(query), user);
  }

  @Get('v1/stream')
  @ApiOperation({
    summary: 'Authenticated Server-Sent Events (SSE) live analytics stream',
    description:
      'Pushes an initial `snapshot` frame followed by real-time `update` frames whenever pipeline events arrive from RabbitMQ or peer replicas, plus periodic keep-alive heartbeats. Authenticates via Authorization Bearer header (never tokens in query strings).',
  })
  @ApiQuery({ name: 'window', required: false, enum: ['1m', '5m', '15m'] })
  @ApiQuery({ name: 'modelVersionId', required: false, type: String })
  @ApiQuery({ name: 'eventType', required: false, enum: [...ANALYTICS_EVENT_TYPES] })
  @ApiQuery({ name: 'reliability', required: false, enum: ['all', 'inDistribution', 'oodFlagged', 'failed'] })
  stream(@Query() query: AnalyticsQueryDto, @CurrentUser() user: AuthUser, @Res() res: Response) {
    if (!this.service.canAcceptStreamClient()) {
      res.setHeader('Retry-After', '5');
      throw new ServiceUnavailableException('Analytics stream capacity reached. Try again shortly.');
    }
    const filter = toFilter(query);
    res.socket?.setNoDelay?.(true);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const subId = this.service.subscribeStream(res, filter, user);
    if (!subId) {
      res.end();
      return;
    }

    // Listen on `res` (not `req`): in Node.js 18+, `req` emits 'close' as soon as the empty GET
    // request body is consumed, whereas `res` emits 'close' only when the SSE stream socket ends.
    res.on('close', () => {
      this.service.unsubscribeStream(subId);
    });
  }

  @Get('v1/diagnostics')
  @Roles('curator', 'admin')
  @ApiOperation({
    summary: 'Operational stream diagnostics (curator and admin only)',
    description:
      'Returns broker connectivity, Redis ZSET/PubSub status, connected SSE clients, deduplication counts, DLQ counters and redacted recent error summaries.',
  })
  diagnostics() {
    return this.service.diagnostics();
  }

  @Post('internal/events/training-epoch')
  @InternalOnly()
  @ApiSecurity('internal')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    summary: 'Internal ingestion endpoint for real ML training epoch progress (blocked at gateway)',
  })
  async ingestTrainingEpoch(@Body() body: TrainingEpochDto) {
    const accepted = await this.service.ingestTrainingEpoch({ ...body });
    return { status: 'accepted', eventId: accepted?.eventId ?? null };
  }
}
