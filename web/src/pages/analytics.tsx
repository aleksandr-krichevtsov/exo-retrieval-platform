import { Pause, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { AnalyticsEventType, ReliabilityFilter, WindowKey } from '@/api/analytics';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Chip } from '@/components/ui/chip';
import { Field, Select } from '@/components/ui/field';
import { Panel } from '@/components/ui/panel';
import { Table, Td, Th } from '@/components/ui/table';
import { LatencyTrendChart, ThroughputBucketsChart, TrainingLossChart } from '@/features/analytics/live-charts';
import { useAnalyticsStream, type StreamConnectionState } from '@/features/analytics/use-analytics-stream';
import { useModelVersions } from '@/features/results/queries';
import { modelLabel } from '@/lib/labels';

const EVENT_TYPE_OPTIONS: { value: '' | AnalyticsEventType; label: string }[] = [
  { value: '', label: 'All event types' },
  { value: 'JobQueued', label: 'JobQueued' },
  { value: 'InferenceStarted', label: 'InferenceStarted' },
  { value: 'InferenceCompleted', label: 'InferenceCompleted' },
  { value: 'InferenceFailed', label: 'InferenceFailed' },
  { value: 'ResultProduced', label: 'ResultProduced' },
  { value: 'ResultStored', label: 'ResultStored' },
  { value: 'ResultRejected', label: 'ResultRejected' },
  { value: 'TrainingEpochReported', label: 'TrainingEpochReported' },
];

const WINDOW_LABELS: Record<WindowKey, string> = {
  '1m': '1 minute',
  '5m': '5 minutes',
  '15m': '15 minutes',
};

function connectionChip(state: StreamConnectionState) {
  if (state === 'live') {
    return (
      <Chip tone="success" dot>
        Live
      </Chip>
    );
  }
  if (state === 'connecting') {
    return (
      <Chip tone="info" dot>
        Connecting…
      </Chip>
    );
  }
  if (state === 'reconnecting') {
    return (
      <Chip tone="warning" dot>
        Reconnecting…
      </Chip>
    );
  }
  return (
    <Chip tone="danger" dot>
      Connection lost
    </Chip>
  );
}

function eventTone(type: AnalyticsEventType): 'success' | 'info' | 'warning' | 'danger' | 'neutral' {
  if (type === 'InferenceCompleted' || type === 'ResultStored') return 'success';
  if (type === 'InferenceFailed' || type === 'ResultRejected') return 'danger';
  if (type === 'InferenceStarted' || type === 'TrainingEpochReported') return 'info';
  return 'neutral';
}

function KpiCard({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="rounded-panel border border-border bg-surface p-4">
      <p className="text-xs font-medium text-muted">{label}</p>
      <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-text">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  );
}

function fmtMs(v: number | null): string {
  return v === null ? '—' : `${v.toFixed(0)} ms`;
}

function fmtPct(v: number | null): string {
  return v === null ? '—' : `${v.toFixed(1)}%`;
}

function shortId(id?: string): string {
  return id ? id.slice(0, 8) : '—';
}

/**
 * Live Real-time Analytics dashboard (`/analytics`):
 * subscribes to `/api/analytics/v1/stream` over Server-Sent Events (no polling) and dynamically
 * updates KPIs, sliding-window charts, per-model breakdowns, real ML training progress, and the
 * PII-anonymized pipeline event stream without reloading the page.
 */
export function AnalyticsPage() {
  const [windowKey, setWindowKey] = useState<WindowKey>('5m');
  const [modelVersionId, setModelVersionId] = useState('');
  const [eventType, setEventType] = useState<'' | AnalyticsEventType>('');
  const [reliability, setReliability] = useState<ReliabilityFilter>('all');

  const versions = useModelVersions();
  const modelNames = useMemo(() => {
    const map = new Map<string, string>();
    for (const v of versions.data ?? []) map.set(v.id, modelLabel(v));
    return map;
  }, [versions.data]);

  const stream = useAnalyticsStream({
    window: windowKey,
    modelVersionId: modelVersionId || undefined,
    eventType: eventType || undefined,
    reliability,
  });

  const snap = stream.snapshot;
  const unavailable = stream.connectionState === 'reconnecting' || stream.connectionState === 'disconnected';

  return (
    <>
      <PageHeader
        title="Live analytics"
        crumbs="Live analytics"
        description="Real-time stream of retrieval pipeline events, sliding-window inference metrics, queue state, and anonymized activity over SSE (target end-to-end latency ≤ 2 s)."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {connectionChip(stream.connectionState)}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => stream.setPaused(!stream.paused)}
              aria-pressed={stream.paused}
            >
              {stream.paused ? <Play aria-hidden /> : <Pause aria-hidden />}
              {stream.paused ? 'Resume UI' : 'Pause UI'}
            </Button>
            <Button size="sm" variant="secondary" onClick={stream.reconnectNow}>
              <RefreshCw aria-hidden />
              Reconnect
            </Button>
          </div>
        }
      />

      {unavailable && (
        <Alert tone="danger" live title="Live data is currently unavailable">
          <p>
            {stream.errorMessage ?? 'The connection to the real-time analytics stream was interrupted.'}{' '}
            {stream.connectionState === 'reconnecting'
              ? `Attempting automatic reconnection (attempt ${stream.reconnectAttempt}) and full snapshot resync.`
              : 'Automatic retries paused or offline. Select Reconnect to restore live updates.'}
          </p>
          <Button className="mt-2.5" size="sm" variant="secondary" onClick={stream.reconnectNow}>
            <RefreshCw aria-hidden /> Reconnect now
          </Button>
        </Alert>
      )}

      <Panel
        title="Stream filters"
        aside={
          <span className="font-mono text-xs">
            {stream.lastUpdatedAt ? `Updated ${stream.lastUpdatedAt.slice(11, 19)} UTC` : 'Awaiting snapshot'} ·{' '}
            {stream.liveUpdatesReceived} live push{stream.liveUpdatesReceived === 1 ? '' : 'es'}
          </span>
        }
      >
        <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4 sm:p-5">
          <Field label="Sliding window">
            {({ id }) => (
              <Select id={id} value={windowKey} onChange={(e) => setWindowKey(e.target.value as WindowKey)}>
                <option value="1m">Last 1 minute (10 s buckets)</option>
                <option value="5m">Last 5 minutes (10 s buckets)</option>
                <option value="15m">Last 15 minutes (30 s buckets)</option>
              </Select>
            )}
          </Field>
          <Field label="Model version">
            {({ id }) => (
              <Select id={id} value={modelVersionId} onChange={(e) => setModelVersionId(e.target.value)}>
                <option value="">All model versions</option>
                {(versions.data ?? []).map((v) => (
                  <option key={v.id} value={v.id}>
                    {modelLabel(v)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Event type">
            {({ id }) => (
              <Select
                id={id}
                value={eventType}
                onChange={(e) => setEventType(e.target.value as '' | AnalyticsEventType)}
              >
                {EVENT_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value || 'all'} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Reliability">
            {({ id }) => (
              <Select id={id} value={reliability} onChange={(e) => setReliability(e.target.value as ReliabilityFilter)}>
                <option value="all">All outcomes</option>
                <option value="inDistribution">In distribution only</option>
                <option value="oodFlagged">OOD flagged only</option>
                <option value="failed">Failed / rejected only</option>
              </Select>
            )}
          </Field>
        </div>
      </Panel>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6" aria-label="Live pipeline metrics">
        <KpiCard
          label="Queue depth"
          value={String(snap?.live.queueDepth ?? 0)}
          detail={`Avg wait ${fmtMs(snap?.summary.queueWaitMs.avg ?? null)}`}
        />
        <KpiCard
          label="In-flight jobs"
          value={String(snap?.live.inFlightJobs ?? 0)}
          detail={`${snap?.summary.jobsQueued ?? 0} queued in ${windowKey}`}
        />
        <KpiCard
          label="Throughput"
          value={snap ? `${snap.summary.throughputJobsPerMin.toFixed(1)}/m` : '0.0/m'}
          detail={`${snap?.summary.eventsTotal ?? 0} events (${snap?.summary.eventsPerMin.toFixed(1) ?? '0.0'}/m)`}
        />
        <KpiCard
          label="Inference p95"
          value={fmtMs(snap?.summary.inferenceLatencyMs.p95 ?? null)}
          detail={`Avg ${fmtMs(snap?.summary.inferenceLatencyMs.avg ?? null)} · n=${snap?.summary.inferenceLatencyMs.samples ?? 0}`}
        />
        <KpiCard
          label="OOD anomaly rate"
          value={fmtPct(snap?.summary.oodRatePct ?? null)}
          detail={
            snap?.summary.meanOodScore !== null && snap?.summary.meanOodScore !== undefined
              ? `Mean score ${snap.summary.meanOodScore.toFixed(2)} (${snap.summary.oodFlaggedCount}/${snap.summary.oodEvaluatedCount})`
              : 'No OOD scores yet'
          }
        />
        <KpiCard
          label="Failure rate"
          value={fmtPct(snap?.summary.failureRatePct ?? null)}
          detail={`${snap?.summary.jobsFailed ?? 0} failed · ${snap?.summary.resultsRejected ?? 0} rejected`}
        />
      </div>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Pipeline throughput & outcomes" aside={`Window: ${WINDOW_LABELS[windowKey]}`}>
          <ThroughputBucketsChart buckets={snap?.buckets ?? []} windowLabel={WINDOW_LABELS[windowKey]} />
        </Panel>
        <Panel title="Inference latency trend" aside="Target: ≤ 1,000 ms (NFR-1)">
          <LatencyTrendChart buckets={snap?.buckets ?? []} windowLabel={WINDOW_LABELS[windowKey]} />
        </Panel>
      </div>

      <Panel
        title="Live ML training progress"
        aside={
          snap && snap.trainingRuns.length > 0
            ? `${snap.trainingRuns.length} active run${snap.trainingRuns.length === 1 ? '' : 's'}`
            : 'Real epochs only'
        }
      >
        {snap && snap.trainingRuns.length > 0 ? (
          <div className="divide-y divide-border">
            {snap.trainingRuns.map((run) => (
              <TrainingLossChart key={run.runId} run={run} />
            ))}
          </div>
        ) : (
          <p className="p-4 text-sm text-muted sm:p-5">
            No ML training run is currently streaming epochs. When a real training run in <code>ml/</code> runs with{' '}
            <code>ANALYTICS_INTERNAL_URL</code> configured, live epoch loss and validation NLL curves appear here
            automatically.
          </p>
        )}
      </Panel>

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Per-model breakdown" aside={`${snap?.byModelVersion.length ?? 0} model version(s)`}>
          {snap && snap.byModelVersion.length > 0 ? (
            <Table>
              <caption className="sr-only">Sliding-window metrics grouped by model version</caption>
              <thead>
                <tr>
                  <Th scope="col">Model version</Th>
                  <Th scope="col">Queued</Th>
                  <Th scope="col">Completed</Th>
                  <Th scope="col">Failed</Th>
                  <Th scope="col">OOD</Th>
                  <Th scope="col">p95 latency</Th>
                </tr>
              </thead>
              <tbody>
                {snap.byModelVersion.map((row) => (
                  <tr key={row.modelVersionId}>
                    <Th scope="row" className="bg-transparent text-sm font-medium text-text">
                      {modelNames.get(row.modelVersionId) ?? shortId(row.modelVersionId)}
                    </Th>
                    <Td className="font-mono">{row.jobsQueued}</Td>
                    <Td className="font-mono">{row.jobsCompleted}</Td>
                    <Td className="font-mono">{row.jobsFailed}</Td>
                    <Td className="font-mono">
                      {row.oodFlagged}/{row.oodEvaluated}
                    </Td>
                    <Td className="font-mono">{fmtMs(row.p95InferenceMs)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="p-4 text-sm text-muted sm:p-5">
              No pipeline jobs recorded in the selected {WINDOW_LABELS[windowKey]} window yet. Submit a retrieval or
              batch job to see live per-model metrics arrive immediately.
            </p>
          )}
        </Panel>

        <Panel
          title="Live anonymized event stream"
          aside={
            <span className="inline-flex items-center gap-1 text-xs">
              <ShieldCheck className="size-3.5" aria-hidden /> PII masked at ingestion
            </span>
          }
        >
          {snap && snap.recentEvents.length > 0 ? (
            <Table>
              <caption className="sr-only">Recent anonymized pipeline events received over SSE</caption>
              <thead>
                <tr>
                  <Th scope="col">Time (UTC)</Th>
                  <Th scope="col">Event</Th>
                  <Th scope="col">Actor</Th>
                  <Th scope="col">Job / Run</Th>
                  <Th scope="col">Metric</Th>
                  <Th scope="col">Lag</Th>
                </tr>
              </thead>
              <tbody>
                {snap.recentEvents.slice(0, 20).map((ev) => (
                  <tr key={ev.eventId}>
                    <Td className="font-mono text-xs">{ev.occurredAt.slice(11, 23)}</Td>
                    <Td>
                      <Chip tone={eventTone(ev.type)}>{ev.type}</Chip>
                    </Td>
                    <Td className="font-mono text-xs">{ev.actorAnonId ?? 'system'}</Td>
                    <Td className="font-mono text-xs">{ev.training ? ev.training.runId : shortId(ev.jobId)}</Td>
                    <Td className="font-mono text-xs">
                      {ev.inferenceDurationMs !== undefined
                        ? `${ev.inferenceDurationMs} ms${ev.isInDistribution === false ? ' · OOD' : ''}`
                        : ev.training
                          ? `ep ${ev.training.epoch}/${ev.training.totalEpochs} (${ev.training.valNll.toFixed(2)})`
                          : ev.errorSummary
                            ? ev.errorSummary
                            : ev.spectrumBins
                              ? `${ev.spectrumBins} bins`
                              : '—'}
                    </Td>
                    <Td className="font-mono text-xs">{ev.processingLagMs} ms</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="p-4 text-sm text-muted sm:p-5">
              Stream connected — listening for live RabbitMQ domain events on <code>exo.events</code>.
            </p>
          )}
        </Panel>
      </div>

      {snap?.staffDiagnostics && (
        <Panel title="Operational stream diagnostics" aside="Staff only (curator / admin)">
          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-5 sm:p-5">
            <div className="rounded-control border border-border bg-bg p-3">
              <p className="text-xs text-muted">RabbitMQ consumer</p>
              <p className="mt-1 font-mono text-sm font-semibold">
                {snap.staffDiagnostics.brokerConnected ? 'Connected' : 'Disconnected'}
              </p>
            </div>
            <div className="rounded-control border border-border bg-bg p-3">
              <p className="text-xs text-muted">Redis ZSET / PubSub</p>
              <p className="mt-1 font-mono text-sm font-semibold">{snap.staffDiagnostics.redisState}</p>
            </div>
            <div className="rounded-control border border-border bg-bg p-3">
              <p className="text-xs text-muted">Active SSE clients</p>
              <p className="mt-1 font-mono text-sm font-semibold">
                {snap.staffDiagnostics.activeSseClients} / {snap.staffDiagnostics.maxSseClients}
              </p>
            </div>
            <div className="rounded-control border border-border bg-bg p-3">
              <p className="text-xs text-muted">Deduplicated / DLQ</p>
              <p className="mt-1 font-mono text-sm font-semibold">
                {snap.staffDiagnostics.deduplicatedEvents} /{' '}
                {snap.staffDiagnostics.deadLetteredInvalid + snap.staffDiagnostics.deadLetteredExhausted}
              </p>
            </div>
            <div className="rounded-control border border-border bg-bg p-3">
              <p className="text-xs text-muted">PubSub pub / recv</p>
              <p className="mt-1 font-mono text-sm font-semibold">
                {snap.staffDiagnostics.pubsubPublished} / {snap.staffDiagnostics.pubsubReceived}
              </p>
            </div>
          </div>
        </Panel>
      )}
    </>
  );
}
