export const ANALYTICS_EVENT_TYPES = [
  'JobQueued',
  'InferenceStarted',
  'InferenceCompleted',
  'InferenceFailed',
  'ResultProduced',
  'ResultStored',
  'ResultRejected',
  'TrainingEpochReported',
] as const;

export type AnalyticsEventType = (typeof ANALYTICS_EVENT_TYPES)[number];

export const WINDOW_CONFIG = {
  '1m': { windowMs: 60_000, bucketMs: 10_000 },
  '5m': { windowMs: 300_000, bucketMs: 10_000 },
  '15m': { windowMs: 900_000, bucketMs: 30_000 },
} as const;

export type WindowKey = keyof typeof WINDOW_CONFIG;

export type ReliabilityFilter = 'all' | 'inDistribution' | 'oodFlagged' | 'failed';

export interface AnalyticsFilter {
  window: WindowKey;
  modelVersionId?: string;
  eventType?: AnalyticsEventType;
  reliability?: ReliabilityFilter;
}

/**
 * Strictly allow-listed, PII-free normalized event produced at the ingestion boundary.
 * Raw emails, user UUIDs, ownerUserId and agentUserId are NEVER stored here.
 */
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

export type RedisState = 'connected' | 'degraded' | 'disabled';

export interface StaffDiagnostics {
  brokerConnected: boolean;
  redisState: RedisState;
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
