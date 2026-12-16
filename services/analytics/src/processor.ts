import {
  AnalyticsFilter,
  AnalyticsSnapshot,
  LatencyStats,
  ModelBreakdown,
  NormalizedAnalyticsEvent,
  ReliabilityFilter,
  StaffDiagnostics,
  TimeBucket,
  TrainingEpochPoint,
  TrainingRunSummary,
  WINDOW_CONFIG,
  WindowKey,
} from './types';

export const MAX_RETENTION_MS = WINDOW_CONFIG['15m'].windowMs;
export const MAX_BUFFERED_EVENTS = 20_000;
export const MAX_DEDUP_IDS = 20_000;
export const MAX_RECENT_EVENTS = 50;
export const MAX_RECENT_ERRORS = 20;
export const MAX_TRAINING_HISTORY = 120;
export const STALE_JOB_MS = 30 * 60_000;

interface JobTracker {
  state: 'queued' | 'running' | 'completed' | 'stored' | 'failed' | 'rejected';
  modelVersionId?: string;
  queuedAtMs?: number;
  startedAtMs?: number;
  updatedAtMs: number;
}

interface TrainingRunTracker {
  runId: string;
  modelId: string;
  totalEpochs: number;
  latestEpoch: number;
  latestTrainNll: number;
  latestValNll: number;
  bestValNll: number;
  lastEpochDurationMs: number;
  updatedAt: string;
  updatedAtMs: number;
  history: TrainingEpochPoint[];
}

/** Nearest-rank percentile over a non-empty ascending numeric array. */
export function percentile(sorted: number[], p: number): number | null {
  if (!sorted.length) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 10) / 10;
}

export function computeLatencyStats(values: number[]): LatencyStats {
  if (!values.length) return { avg: null, p50: null, p95: null, max: null, samples: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    avg: Math.round((sum / sorted.length) * 10) / 10,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: Math.round(sorted[sorted.length - 1] * 10) / 10,
    samples: sorted.length,
  };
}

function matchesReliability(e: NormalizedAnalyticsEvent, reliability: ReliabilityFilter): boolean {
  if (reliability === 'all') return true;
  if (reliability === 'failed') return e.type === 'InferenceFailed' || e.type === 'ResultRejected';
  if (reliability === 'inDistribution') return e.isInDistribution === true;
  if (reliability === 'oodFlagged') return e.isInDistribution === false;
  return true;
}

/**
 * Pure, isolated real-time stream processing and sliding-window aggregation engine (Layer 2).
 *
 * Maintains bounded rolling event state (15 minutes max retention), deduplicates at-least-once
 * broker deliveries by eventId, tracks live in-flight job/queue state, computes sliding-window
 * percentiles, OOD rates, failure rates, per-model breakdowns, and real ML training curves.
 */
export class AnalyticsProcessor {
  private events: NormalizedAnalyticsEvent[] = [];
  private readonly seenIds = new Set<string>();
  private readonly seenOrder: string[] = [];
  private readonly jobs = new Map<string, JobTracker>();
  private readonly trainingRuns = new Map<string, TrainingRunTracker>();
  private readonly recentErrors: {
    occurredAt: string;
    type: NormalizedAnalyticsEvent['type'];
    jobId?: string;
    summary: string;
  }[] = [];
  private deduplicatedCount = 0;

  constructor(private readonly now: () => number = () => Date.now()) {}

  get deduplicatedEvents(): number {
    return this.deduplicatedCount;
  }

  get recentErrorEntries() {
    return [...this.recentErrors];
  }

  /**
   * Ingests one already-anonymized event. Returns the enriched event (with computed queueWaitMs /
   * endToEndLatencyMs / modelVersionId propagated from job state) or null if it was a duplicate.
   */
  ingest(input: NormalizedAnalyticsEvent): NormalizedAnalyticsEvent | null {
    if (this.seenIds.has(input.eventId)) {
      this.deduplicatedCount += 1;
      return null;
    }
    this.seenIds.add(input.eventId);
    this.seenOrder.push(input.eventId);
    if (this.seenOrder.length > MAX_DEDUP_IDS) {
      const oldest = this.seenOrder.shift();
      if (oldest) this.seenIds.delete(oldest);
    }

    const event: NormalizedAnalyticsEvent = { ...input };
    this.updateJobState(event);
    this.updateTrainingState(event);

    if (event.type === 'InferenceFailed' || event.type === 'ResultRejected') {
      this.recentErrors.unshift({
        occurredAt: event.occurredAt,
        type: event.type,
        ...(event.jobId ? { jobId: event.jobId } : {}),
        summary: event.errorSummary ?? event.type,
      });
      if (this.recentErrors.length > MAX_RECENT_ERRORS) this.recentErrors.length = MAX_RECENT_ERRORS;
    }

    this.events.push(event);
    this.prune(Math.max(this.now(), event.occurredAtMs));
    return event;
  }

  /** Restores events loaded from Redis ZSET on replica startup (in chronological order, without counting duplicates). */
  hydrate(events: NormalizedAnalyticsEvent[]): number {
    const sorted = [...events].sort((a, b) => a.occurredAtMs - b.occurredAtMs);
    let added = 0;
    for (const ev of sorted) {
      if (this.seenIds.has(ev.eventId)) continue;
      if (this.ingest(ev)) added += 1;
    }
    return added;
  }

  /** Current live queue depth and running in-flight job counts. */
  liveCounts(nowMs = this.now(), modelVersionId?: string): { queueDepth: number; inFlightJobs: number } {
    this.pruneJobs(nowMs);
    let queueDepth = 0;
    let inFlightJobs = 0;
    for (const j of this.jobs.values()) {
      if (modelVersionId && j.modelVersionId !== modelVersionId) continue;
      if (j.state === 'queued') queueDepth += 1;
      else if (j.state === 'running') inFlightJobs += 1;
    }
    return { queueDepth, inFlightJobs };
  }

  /** Computes a complete sliding-window snapshot for the requested window and filters. */
  snapshot(filter: AnalyticsFilter, staffDiagnostics?: StaffDiagnostics, nowMs = this.now()): AnalyticsSnapshot {
    this.prune(nowMs);
    const windowKey: WindowKey = filter.window in WINDOW_CONFIG ? filter.window : '5m';
    const { windowMs, bucketMs } = WINDOW_CONFIG[windowKey];
    const reliability: ReliabilityFilter = filter.reliability ?? 'all';
    // Fixed aligned sliding buckets: align cutoffMs with firstBucketStart so summary totals and chart buckets match 1:1.
    const bucketCount = Math.round(windowMs / bucketMs);
    const latestBucketStart = Math.floor(nowMs / bucketMs) * bucketMs;
    const firstBucketStart = latestBucketStart - (bucketCount - 1) * bucketMs;
    const cutoffMs = firstBucketStart;

    const matching = this.events.filter((e) => {
      if (e.occurredAtMs < cutoffMs) return false;
      if (filter.modelVersionId && e.modelVersionId !== filter.modelVersionId) return false;
      if (filter.eventType && e.type !== filter.eventType) return false;
      if (!matchesReliability(e, reliability)) return false;
      return true;
    });

    let jobsQueued = 0;
    let jobsStarted = 0;
    let jobsCompleted = 0;
    let jobsFailed = 0;
    let resultsStored = 0;
    let resultsRejected = 0;
    const terminalJobIds = new Set<string>();
    const failedJobIds = new Set<string>();
    let anonymousTerminal = 0;
    let anonymousFailed = 0;
    let oodFlaggedCount = 0;
    let oodEvaluatedCount = 0;
    const oodScores: number[] = [];
    const inferenceLatencies: number[] = [];
    const queueWaits: number[] = [];
    const endToEndLatencies: number[] = [];

    // Per-model breakdown accumulator
    const byModel = new Map<
      string,
      {
        jobsQueued: number;
        jobsCompleted: number;
        jobsFailed: number;
        oodFlagged: number;
        oodEvaluated: number;
        latencies: number[];
      }
    >();
    const modelSlot = (mvId: string) => {
      let s = byModel.get(mvId);
      if (!s) {
        s = { jobsQueued: 0, jobsCompleted: 0, jobsFailed: 0, oodFlagged: 0, oodEvaluated: 0, latencies: [] };
        byModel.set(mvId, s);
      }
      return s;
    };

    const bucketAcc: {
      bucketStartMs: number;
      events: number;
      jobsQueued: number;
      jobsCompleted: number;
      jobsFailed: number;
      oodFlagged: number;
      latencies: number[];
    }[] = Array.from({ length: bucketCount }, (_, i) => ({
      bucketStartMs: firstBucketStart + i * bucketMs,
      events: 0,
      jobsQueued: 0,
      jobsCompleted: 0,
      jobsFailed: 0,
      oodFlagged: 0,
      latencies: [],
    }));

    for (const e of matching) {
      const bIdx = Math.min(bucketCount - 1, Math.floor((e.occurredAtMs - firstBucketStart) / bucketMs));
      const bucket = bIdx >= 0 ? bucketAcc[bIdx] : undefined;
      if (bucket) bucket.events += 1;

      if (e.type === 'JobQueued') {
        jobsQueued += 1;
        if (bucket) bucket.jobsQueued += 1;
        if (e.modelVersionId) modelSlot(e.modelVersionId).jobsQueued += 1;
      } else if (e.type === 'InferenceStarted') {
        jobsStarted += 1;
        if (e.queueWaitMs !== undefined) queueWaits.push(e.queueWaitMs);
      } else if (e.type === 'InferenceCompleted') {
        jobsCompleted += 1;
        if (e.jobId) terminalJobIds.add(e.jobId);
        else anonymousTerminal += 1;
        if (bucket) bucket.jobsCompleted += 1;
        if (e.inferenceDurationMs !== undefined) {
          inferenceLatencies.push(e.inferenceDurationMs);
          if (bucket) bucket.latencies.push(e.inferenceDurationMs);
        }
        if (e.oodScore !== undefined) oodScores.push(e.oodScore);
        if (e.isInDistribution !== undefined) {
          oodEvaluatedCount += 1;
          if (!e.isInDistribution) {
            oodFlaggedCount += 1;
            if (bucket) bucket.oodFlagged += 1;
          }
        }
        if (e.modelVersionId) {
          const m = modelSlot(e.modelVersionId);
          m.jobsCompleted += 1;
          if (e.inferenceDurationMs !== undefined) m.latencies.push(e.inferenceDurationMs);
          if (e.isInDistribution !== undefined) {
            m.oodEvaluated += 1;
            if (!e.isInDistribution) m.oodFlagged += 1;
          }
        }
      } else if (e.type === 'InferenceFailed') {
        jobsFailed += 1;
        if (e.jobId) {
          terminalJobIds.add(e.jobId);
          failedJobIds.add(e.jobId);
        } else {
          anonymousTerminal += 1;
          anonymousFailed += 1;
        }
        if (bucket) bucket.jobsFailed += 1;
        if (e.modelVersionId) modelSlot(e.modelVersionId).jobsFailed += 1;
      } else if (e.type === 'ResultStored') {
        resultsStored += 1;
        if (e.endToEndLatencyMs !== undefined) endToEndLatencies.push(e.endToEndLatencyMs);
      } else if (e.type === 'ResultRejected') {
        resultsRejected += 1;
        if (e.jobId) {
          terminalJobIds.add(e.jobId);
          failedJobIds.add(e.jobId);
        } else {
          anonymousTerminal += 1;
          anonymousFailed += 1;
        }
        if (bucket) bucket.jobsFailed += 1;
        if (e.modelVersionId) modelSlot(e.modelVersionId).jobsFailed += 1;
      }
    }

    const windowMinutes = windowMs / 60_000;
    const eventsPerMin = Math.round((matching.length / windowMinutes) * 10) / 10;
    const throughputJobsPerMin = Math.round((jobsCompleted / windowMinutes) * 10) / 10;
    // Deduplicate terminal jobs by jobId so a job that completed inference and was then rejected is counted once.
    const terminalJobs = terminalJobIds.size + anonymousTerminal;
    const failedJobs = failedJobIds.size + anonymousFailed;
    const failureRatePct = terminalJobs > 0 ? Math.round((failedJobs / terminalJobs) * 1000) / 10 : null;
    const oodRatePct = oodEvaluatedCount > 0 ? Math.round((oodFlaggedCount / oodEvaluatedCount) * 1000) / 10 : null;
    const meanOodScore =
      oodScores.length > 0 ? Math.round((oodScores.reduce((a, v) => a + v, 0) / oodScores.length) * 100) / 100 : null;

    const buckets: TimeBucket[] = bucketAcc.map((b) => {
      const stats = computeLatencyStats(b.latencies);
      return {
        bucketStart: new Date(b.bucketStartMs).toISOString(),
        bucketStartMs: b.bucketStartMs,
        events: b.events,
        jobsQueued: b.jobsQueued,
        jobsCompleted: b.jobsCompleted,
        jobsFailed: b.jobsFailed,
        oodFlagged: b.oodFlagged,
        avgInferenceMs: stats.avg,
        p95InferenceMs: stats.p95,
      };
    });

    const byModelVersion: ModelBreakdown[] = [...byModel.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([modelVersionId, m]) => {
        const stats = computeLatencyStats(m.latencies);
        return {
          modelVersionId,
          jobsQueued: m.jobsQueued,
          jobsCompleted: m.jobsCompleted,
          jobsFailed: m.jobsFailed,
          oodFlagged: m.oodFlagged,
          oodEvaluated: m.oodEvaluated,
          avgInferenceMs: stats.avg,
          p95InferenceMs: stats.p95,
        };
      });

    const trainingRuns: TrainingRunSummary[] = [...this.trainingRuns.values()]
      .filter((r) => r.updatedAtMs >= nowMs - MAX_RETENTION_MS)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .map((r) => ({
        runId: r.runId,
        modelId: r.modelId,
        latestEpoch: r.latestEpoch,
        totalEpochs: r.totalEpochs,
        progressPct: Math.min(100, Math.round((r.latestEpoch / Math.max(r.totalEpochs, 1)) * 1000) / 10),
        latestTrainNll: r.latestTrainNll,
        latestValNll: r.latestValNll,
        bestValNll: r.bestValNll,
        lastEpochDurationMs: r.lastEpochDurationMs,
        updatedAt: r.updatedAt,
        history: r.history,
      }));

    const recentEvents = matching.slice(-MAX_RECENT_EVENTS).reverse();

    return {
      generatedAt: new Date(nowMs).toISOString(),
      window: windowKey,
      windowMs,
      bucketMs,
      filters: {
        modelVersionId: filter.modelVersionId ?? null,
        eventType: filter.eventType ?? null,
        reliability,
      },
      live: this.liveCounts(nowMs, filter.modelVersionId),
      summary: {
        eventsTotal: matching.length,
        eventsPerMin,
        jobsQueued,
        jobsStarted,
        jobsCompleted,
        jobsFailed,
        resultsStored,
        resultsRejected,
        throughputJobsPerMin,
        inferenceLatencyMs: computeLatencyStats(inferenceLatencies),
        queueWaitMs: computeLatencyStats(queueWaits),
        endToEndLatencyMs: computeLatencyStats(endToEndLatencies),
        oodRatePct,
        oodFlaggedCount,
        oodEvaluatedCount,
        meanOodScore,
        failureRatePct,
      },
      buckets,
      byModelVersion,
      trainingRuns,
      recentEvents,
      ...(staffDiagnostics ? { staffDiagnostics } : {}),
    };
  }

  private updateJobState(event: NormalizedAnalyticsEvent): void {
    const jobId = event.jobId;
    if (!jobId) return;
    const prev = this.jobs.get(jobId);
    const modelVersionId = event.modelVersionId ?? prev?.modelVersionId;
    if (modelVersionId && !event.modelVersionId) event.modelVersionId = modelVersionId;

    if (event.type === 'JobQueued') {
      // Allow re-queueing a previously failed/rejected job, but never let a late out-of-order JobQueued
      // regress a job that is already running, completed or stored (which would permanently inflate queueDepth).
      if (prev && prev.state !== 'failed' && prev.state !== 'rejected') {
        prev.queuedAtMs = prev.queuedAtMs ?? event.occurredAtMs;
        prev.modelVersionId = prev.modelVersionId ?? modelVersionId;
        prev.updatedAtMs = Math.max(prev.updatedAtMs, event.occurredAtMs);
      } else {
        this.jobs.set(jobId, {
          state: 'queued',
          modelVersionId,
          queuedAtMs: event.occurredAtMs,
          updatedAtMs: event.occurredAtMs,
        });
      }
    } else if (event.type === 'InferenceStarted') {
      if (prev?.queuedAtMs !== undefined && event.occurredAtMs >= prev.queuedAtMs) {
        event.queueWaitMs = Math.round(event.occurredAtMs - prev.queuedAtMs);
      }
      if (
        prev &&
        (prev.state === 'completed' || prev.state === 'stored' || prev.state === 'failed' || prev.state === 'rejected')
      ) {
        prev.startedAtMs = prev.startedAtMs ?? event.occurredAtMs;
        prev.modelVersionId = prev.modelVersionId ?? modelVersionId;
        prev.updatedAtMs = Math.max(prev.updatedAtMs, event.occurredAtMs);
      } else {
        this.jobs.set(jobId, {
          state: 'running',
          modelVersionId,
          queuedAtMs: prev?.queuedAtMs,
          startedAtMs: event.occurredAtMs,
          updatedAtMs: event.occurredAtMs,
        });
      }
    } else if (event.type === 'InferenceCompleted') {
      this.jobs.set(jobId, {
        state: prev?.state === 'stored' ? 'stored' : 'completed',
        modelVersionId,
        queuedAtMs: prev?.queuedAtMs,
        startedAtMs: prev?.startedAtMs,
        updatedAtMs: Math.max(prev?.updatedAtMs ?? 0, event.occurredAtMs),
      });
    } else if (event.type === 'ResultProduced') {
      if (prev) {
        prev.modelVersionId = modelVersionId;
        prev.updatedAtMs = event.occurredAtMs;
      }
    } else if (event.type === 'ResultStored') {
      if (prev?.queuedAtMs !== undefined && event.occurredAtMs >= prev.queuedAtMs) {
        event.endToEndLatencyMs = Math.round(event.occurredAtMs - prev.queuedAtMs);
      }
      this.jobs.set(jobId, {
        state: 'stored',
        modelVersionId,
        queuedAtMs: prev?.queuedAtMs,
        startedAtMs: prev?.startedAtMs,
        updatedAtMs: event.occurredAtMs,
      });
    } else if (event.type === 'InferenceFailed') {
      this.jobs.set(jobId, {
        state: 'failed',
        modelVersionId,
        queuedAtMs: prev?.queuedAtMs,
        startedAtMs: prev?.startedAtMs,
        updatedAtMs: event.occurredAtMs,
      });
    } else if (event.type === 'ResultRejected') {
      this.jobs.set(jobId, {
        state: 'rejected',
        modelVersionId,
        queuedAtMs: prev?.queuedAtMs,
        startedAtMs: prev?.startedAtMs,
        updatedAtMs: event.occurredAtMs,
      });
    }
  }

  private updateTrainingState(event: NormalizedAnalyticsEvent): void {
    const t = event.training;
    if (!t) return;
    let run = this.trainingRuns.get(t.runId);
    if (!run) {
      run = {
        runId: t.runId,
        modelId: t.modelId,
        totalEpochs: t.totalEpochs,
        latestEpoch: t.epoch,
        latestTrainNll: t.trainNll,
        latestValNll: t.valNll,
        bestValNll: t.bestValNll,
        lastEpochDurationMs: t.epochDurationMs,
        updatedAt: event.occurredAt,
        updatedAtMs: event.occurredAtMs,
        history: [],
      };
      this.trainingRuns.set(t.runId, run);
    }
    run.modelId = t.modelId;
    run.totalEpochs = t.totalEpochs;
    run.latestEpoch = Math.max(run.latestEpoch, t.epoch);
    run.latestTrainNll = t.trainNll;
    run.latestValNll = t.valNll;
    run.bestValNll = Math.min(run.bestValNll, t.bestValNll);
    run.lastEpochDurationMs = t.epochDurationMs;
    run.updatedAt = event.occurredAt;
    run.updatedAtMs = event.occurredAtMs;
    run.history.push({
      epoch: t.epoch,
      trainNll: t.trainNll,
      valNll: t.valNll,
      bestValNll: t.bestValNll,
      epochDurationMs: t.epochDurationMs,
      reportedAt: event.occurredAt,
    });
    if (run.history.length > MAX_TRAINING_HISTORY) {
      run.history.splice(0, run.history.length - MAX_TRAINING_HISTORY);
    }
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - MAX_RETENTION_MS;
    if (this.events.length && this.events[0].occurredAtMs < cutoff) {
      this.events = this.events.filter((e) => e.occurredAtMs >= cutoff);
    }
    if (this.events.length > MAX_BUFFERED_EVENTS) {
      this.events.splice(0, this.events.length - MAX_BUFFERED_EVENTS);
    }
    this.pruneJobs(nowMs);
    for (const [runId, run] of this.trainingRuns) {
      if (run.updatedAtMs < cutoff) this.trainingRuns.delete(runId);
    }
  }

  private pruneJobs(nowMs: number): void {
    const terminalCutoff = nowMs - MAX_RETENTION_MS;
    const openCutoff = nowMs - STALE_JOB_MS;
    for (const [id, job] of this.jobs) {
      const open = job.state === 'queued' || job.state === 'running';
      if ((open && job.updatedAtMs < openCutoff) || (!open && job.updatedAtMs < terminalCutoff)) {
        this.jobs.delete(id);
      }
    }
  }
}
