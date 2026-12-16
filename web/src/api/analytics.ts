import { ApiError, currentToken, handleUnauthorized, messageOf, request } from './client';

export type AnalyticsEventType =
  | 'JobQueued'
  | 'InferenceStarted'
  | 'InferenceCompleted'
  | 'InferenceFailed'
  | 'ResultProduced'
  | 'ResultStored'
  | 'ResultRejected'
  | 'TrainingEpochReported';

export type WindowKey = '1m' | '5m' | '15m';
export type ReliabilityFilter = 'all' | 'inDistribution' | 'oodFlagged' | 'failed';

export interface AnalyticsQueryParams {
  window: WindowKey;
  modelVersionId?: string;
  eventType?: AnalyticsEventType | '';
  reliability?: ReliabilityFilter;
}

export interface NormalizedAnalyticsEvent {
  eventId: string;
  type: AnalyticsEventType;
  occurredAt: string;
  occurredAtMs: number;
  receivedAt: string;
  receivedAtMs: number;
  processingLagMs: number;
  jobId?: string;
  batchId?: string;
  resultId?: string;
  modelVersionId?: string;
  actorAnonId?: string;
  spectrumBins?: number;
  inferenceDurationMs?: number;
  queueWaitMs?: number;
  endToEndLatencyMs?: number;
  isInDistribution?: boolean;
  oodScore?: number;
  oodThreshold?: number;
  softwareVersion?: string;
  parameterCount?: number;
  errorSummary?: string;
  training?: {
    runId: string;
    modelId: string;
    epoch: number;
    totalEpochs: number;
    trainNll: number;
    valNll: number;
    bestValNll: number;
    epochDurationMs: number;
  };
}

export interface LatencyStats {
  avg: number | null;
  p50: number | null;
  p95: number | null;
  max: number | null;
  samples: number;
}

export interface TimeBucket {
  bucketStart: string;
  bucketStartMs: number;
  events: number;
  jobsQueued: number;
  jobsCompleted: number;
  jobsFailed: number;
  oodFlagged: number;
  avgInferenceMs: number | null;
  p95InferenceMs: number | null;
}

export interface ModelBreakdown {
  modelVersionId: string;
  jobsQueued: number;
  jobsCompleted: number;
  jobsFailed: number;
  oodFlagged: number;
  oodEvaluated: number;
  avgInferenceMs: number | null;
  p95InferenceMs: number | null;
}

export interface TrainingEpochPoint {
  epoch: number;
  trainNll: number;
  valNll: number;
  bestValNll: number;
  epochDurationMs: number;
  reportedAt: string;
}

export interface TrainingRunSummary {
  runId: string;
  modelId: string;
  latestEpoch: number;
  totalEpochs: number;
  progressPct: number;
  latestTrainNll: number;
  latestValNll: number;
  bestValNll: number;
  lastEpochDurationMs: number;
  updatedAt: string;
  history: TrainingEpochPoint[];
}

export interface StaffDiagnostics {
  brokerConnected: boolean;
  redisState: 'connected' | 'degraded' | 'disabled';
  activeSseClients: number;
  maxSseClients: number;
  deadLetteredInvalid: number;
  deadLetteredExhausted: number;
  deduplicatedEvents: number;
  droppedSlowClients: number;
  pubsubPublished: number;
  pubsubReceived: number;
  recentErrors: { occurredAt: string; type: AnalyticsEventType; jobId?: string; summary: string }[];
}

export interface AnalyticsSnapshot {
  generatedAt: string;
  window: WindowKey;
  windowMs: number;
  bucketMs: number;
  filters: {
    modelVersionId: string | null;
    eventType: AnalyticsEventType | null;
    reliability: ReliabilityFilter;
  };
  live: {
    queueDepth: number;
    inFlightJobs: number;
  };
  summary: {
    eventsTotal: number;
    eventsPerMin: number;
    jobsQueued: number;
    jobsStarted: number;
    jobsCompleted: number;
    jobsFailed: number;
    resultsStored: number;
    resultsRejected: number;
    throughputJobsPerMin: number;
    inferenceLatencyMs: LatencyStats;
    queueWaitMs: LatencyStats;
    endToEndLatencyMs: LatencyStats;
    oodRatePct: number | null;
    oodFlaggedCount: number;
    oodEvaluatedCount: number;
    meanOodScore: number | null;
    failureRatePct: number | null;
  };
  buckets: TimeBucket[];
  byModelVersion: ModelBreakdown[];
  trainingRuns: TrainingRunSummary[];
  recentEvents: NormalizedAnalyticsEvent[];
  staffDiagnostics?: StaffDiagnostics;
}

export type AnalyticsStreamFrame =
  | { type: 'snapshot'; snapshot: AnalyticsSnapshot }
  | { type: 'update'; event: NormalizedAnalyticsEvent; snapshot: AnalyticsSnapshot };

export function buildAnalyticsQuery(params: AnalyticsQueryParams): string {
  const sp = new URLSearchParams({ window: params.window });
  if (params.modelVersionId) sp.set('modelVersionId', params.modelVersionId);
  if (params.eventType) sp.set('eventType', params.eventType);
  if (params.reliability && params.reliability !== 'all') sp.set('reliability', params.reliability);
  return sp.toString();
}

export const analyticsApi = {
  snapshot: (params: AnalyticsQueryParams) =>
    request<AnalyticsSnapshot>(`/analytics/v1/snapshot?${buildAnalyticsQuery(params)}`),
  diagnostics: () => request<StaffDiagnostics>('/analytics/v1/diagnostics'),
};

/** Parses SSE blocks from a streaming chunk buffer, ignoring keep-alive comments (`: heartbeat ...`). */
export function parseAnalyticsSse(buffer: string): { frames: AnalyticsStreamFrame[]; rest: string } {
  const frames: AnalyticsStreamFrame[] = [];
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      const parsed = JSON.parse(data) as AnalyticsStreamFrame;
      if (parsed && (parsed.type === 'snapshot' || parsed.type === 'update') && parsed.snapshot) {
        frames.push(parsed);
      }
    } catch {
      // Malformed partial frame ignored; next snapshot/update resyncs state cleanly.
    }
  }
  return { frames, rest };
}

export interface StreamAnalyticsOptions {
  /** Abort if HTTP response headers do not arrive within this duration (ms). Default 5,000 ms. */
  connectTimeoutMs?: number;
  /** Abort if no bytes (events or server heartbeats) arrive for this duration (ms). Default 10,000 ms. */
  stallTimeoutMs?: number;
}

/**
 * Opens an authenticated Server-Sent Events stream against `/api/analytics/v1/stream`
 * using `Authorization: Bearer <token>` (tokens are never placed in query parameters).
 * Enforces both a connect timeout and a heartbeat liveness watchdog so silent upstream/proxy
 * stalls surface immediately and trigger automatic reconnection.
 */
export async function streamAnalytics(
  params: AnalyticsQueryParams,
  onFrame: (frame: AnalyticsStreamFrame) => void,
  signal: AbortSignal,
  opts: StreamAnalyticsOptions = {},
): Promise<void> {
  const connectTimeoutMs = opts.connectTimeoutMs ?? 5_000;
  const stallTimeoutMs = opts.stallTimeoutMs ?? 10_000;

  const attemptController = new AbortController();
  const onOuterAbort = () => attemptController.abort();
  if (signal.aborted) {
    attemptController.abort();
    return;
  }
  signal.addEventListener('abort', onOuterAbort, { once: true });

  let connectTimedOut = false;
  let stallTimedOut = false;
  let connectTimer: ReturnType<typeof setTimeout> | undefined;
  let stallTimer: ReturnType<typeof setTimeout> | undefined;

  const clearTimers = () => {
    if (connectTimer) {
      clearTimeout(connectTimer);
      connectTimer = undefined;
    }
    if (stallTimer) {
      clearTimeout(stallTimer);
      stallTimer = undefined;
    }
  };

  try {
    const headers = new Headers({ accept: 'text/event-stream' });
    const token = currentToken();
    if (token) headers.set('authorization', `Bearer ${token}`);

    if (connectTimeoutMs > 0) {
      connectTimer = setTimeout(() => {
        connectTimedOut = true;
        attemptController.abort();
      }, connectTimeoutMs);
    }

    let res: Response;
    try {
      res = await fetch(`/api/analytics/v1/stream?${buildAnalyticsQuery(params)}`, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: attemptController.signal,
      });
    } catch (err) {
      if (signal.aborted) return;
      if (connectTimedOut) {
        throw new ApiError(0, 'Timed out connecting to the live analytics stream.');
      }
      throw new ApiError(0, err instanceof Error ? err.message : 'Unable to reach the live analytics stream.');
    } finally {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = undefined;
      }
    }

    if (!res.ok) {
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      if (res.status === 401) handleUnauthorized();
      throw new ApiError(
        res.status,
        messageOf(res.status, body),
        res.headers.get('x-correlation-id') ?? undefined,
        Number(res.headers.get('retry-after')) || undefined,
      );
    }
    if (!res.body) throw new ApiError(0, 'The live analytics stream returned an empty response body.');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const armStallWatchdog = () => {
      if (stallTimer) clearTimeout(stallTimer);
      if (stallTimeoutMs > 0) {
        stallTimer = setTimeout(() => {
          stallTimedOut = true;
          attemptController.abort();
          void reader.cancel().catch(() => undefined);
        }, stallTimeoutMs);
      }
    };

    try {
      armStallWatchdog();
      for (;;) {
        const { value, done } = await reader.read();
        if (stallTimedOut) {
          throw new ApiError(0, 'Live analytics stream heartbeat timed out.');
        }
        if (value && value.byteLength > 0) {
          armStallWatchdog();
          buffer += decoder.decode(value, { stream: true });
        }
        const parsed = parseAnalyticsSse(done ? `${buffer}\n\n` : buffer);
        buffer = parsed.rest;
        for (const frame of parsed.frames) onFrame(frame);
        if (done) break;
      }
    } catch (err) {
      if (signal.aborted) return;
      if (stallTimedOut) {
        throw new ApiError(0, 'Live analytics stream heartbeat timed out.');
      }
      throw err instanceof ApiError
        ? err
        : new ApiError(0, err instanceof Error ? err.message : 'The live analytics stream was interrupted.');
    } finally {
      clearTimers();
      await reader.cancel().catch(() => undefined);
    }
  } finally {
    clearTimers();
    signal.removeEventListener('abort', onOuterAbort);
  }
}
