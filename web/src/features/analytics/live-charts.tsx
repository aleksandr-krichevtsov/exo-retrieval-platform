import type { TimeBucket, TrainingRunSummary } from '@/api/analytics';

function shortTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(11, 19);
}

/**
 * Live stacked throughput bar chart across sliding-window buckets (completed, failed, OOD-flagged).
 * Uses UX design-system CSS tokens so Space (dark) and Science (light) stay WCAG AA compliant.
 */
export function ThroughputBucketsChart({ buckets, windowLabel }: { buckets: TimeBucket[]; windowLabel: string }) {
  const w = 640;
  const h = 190;
  const pad = { top: 14, right: 16, bottom: 28, left: 36 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const totals = buckets.map((b) => Math.max(b.events, b.jobsCompleted + b.jobsFailed));
  const maxY = Math.max(4, ...totals);
  const stepX = buckets.length > 0 ? plotW / buckets.length : plotW;
  const barW = Math.max(4, Math.min(22, stepX * 0.72));
  const yOf = (v: number) => pad.top + plotH - (v / maxY) * plotH;

  const firstLabel = buckets[0] ? shortTime(buckets[0].bucketStart) : '';
  const midLabel = buckets[Math.floor(buckets.length / 2)]
    ? shortTime(buckets[Math.floor(buckets.length / 2)].bucketStart)
    : '';
  const lastLabel = buckets.length ? shortTime(buckets[buckets.length - 1].bucketStart) : '';

  return (
    <div className="p-4 sm:p-5">
      <svg
        role="img"
        aria-label={`Pipeline events and completed jobs over the last ${windowLabel}`}
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full select-none"
      >
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(maxY * frac);
          const y = yOf(val);
          return (
            <g key={frac}>
              <line x1={pad.left} x2={w - pad.right} y1={y} y2={y} stroke="rgb(var(--plot-grid))" strokeWidth="1" />
              <text
                x={pad.left - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="rgb(var(--muted))"
                fontFamily="IBM Plex Mono, monospace"
              >
                {val}
              </text>
            </g>
          );
        })}

        {buckets.map((b, i) => {
          const x = pad.left + i * stepX + (stepX - barW) / 2;
          const totalH = (b.events / maxY) * plotH;
          const compH = (b.jobsCompleted / maxY) * plotH;
          const failH = (b.jobsFailed / maxY) * plotH;
          return (
            <g key={b.bucketStartMs}>
              {totalH > 0 && (
                <rect
                  x={x}
                  y={pad.top + plotH - totalH}
                  width={barW}
                  height={totalH}
                  rx="2"
                  fill="rgb(var(--plot-band))"
                />
              )}
              {compH > 0 && (
                <rect
                  x={x}
                  y={pad.top + plotH - compH}
                  width={barW}
                  height={compH}
                  rx="2"
                  fill="rgb(var(--plot-line))"
                />
              )}
              {failH > 0 && (
                <rect
                  x={x}
                  y={pad.top + plotH - compH - failH}
                  width={barW}
                  height={failH}
                  rx="2"
                  fill="rgb(var(--danger))"
                />
              )}
              {b.oodFlagged > 0 && (
                <circle
                  cx={x + barW / 2}
                  cy={Math.max(pad.top + 4, pad.top + plotH - totalH - 5)}
                  r="3"
                  fill="rgb(var(--warning))"
                />
              )}
            </g>
          );
        })}

        <text x={pad.left} y={h - 6} fontSize="10" fill="rgb(var(--muted))" fontFamily="IBM Plex Mono, monospace">
          {firstLabel}
        </text>
        <text
          x={pad.left + plotW / 2}
          y={h - 6}
          textAnchor="middle"
          fontSize="10"
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Mono, monospace"
        >
          {midLabel}
        </text>
        <text
          x={w - pad.right}
          y={h - 6}
          textAnchor="end"
          fontSize="10"
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Mono, monospace"
        >
          {lastLabel}
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-plot-band" aria-hidden /> All events
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-plot-line" aria-hidden /> Completed jobs
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-sm bg-danger" aria-hidden /> Failed / rejected
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full bg-warning" aria-hidden /> OOD flagged
        </span>
      </div>
    </div>
  );
}

/**
 * Live inference latency trend chart (avg & p95 ms per sliding-window bucket) with the 1,000 ms NFR-1 budget line.
 */
export function LatencyTrendChart({ buckets, windowLabel }: { buckets: TimeBucket[]; windowLabel: string }) {
  const w = 640;
  const h = 190;
  const pad = { top: 14, right: 16, bottom: 28, left: 46 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const vals = buckets.flatMap((b) => [b.avgInferenceMs ?? 0, b.p95InferenceMs ?? 0]);
  const maxY = Math.max(1000, ...vals) * 1.1;
  const xOf = (i: number) => pad.left + (buckets.length > 1 ? (i / (buckets.length - 1)) * plotW : plotW / 2);
  const yOf = (v: number) => pad.top + plotH - (v / maxY) * plotH;

  const avgPts = buckets
    .map((b, i) => (b.avgInferenceMs !== null ? `${xOf(i).toFixed(1)},${yOf(b.avgInferenceMs).toFixed(1)}` : null))
    .filter((p): p is string => p !== null);
  const p95Pts = buckets
    .map((b, i) => (b.p95InferenceMs !== null ? `${xOf(i).toFixed(1)},${yOf(b.p95InferenceMs).toFixed(1)}` : null))
    .filter((p): p is string => p !== null);

  const budgetY = yOf(1000);
  const firstLabel = buckets[0] ? shortTime(buckets[0].bucketStart) : '';
  const lastLabel = buckets.length ? shortTime(buckets[buckets.length - 1].bucketStart) : '';

  return (
    <div className="p-4 sm:p-5">
      <svg
        role="img"
        aria-label={`Inference latency average and p95 in milliseconds over the last ${windowLabel}`}
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full select-none"
      >
        {[0, 0.5, 1].map((frac) => {
          const val = Math.round(maxY * frac);
          const y = yOf(val);
          return (
            <g key={frac}>
              <line x1={pad.left} x2={w - pad.right} y1={y} y2={y} stroke="rgb(var(--plot-grid))" strokeWidth="1" />
              <text
                x={pad.left - 6}
                y={y + 4}
                textAnchor="end"
                fontSize="10"
                fill="rgb(var(--muted))"
                fontFamily="IBM Plex Mono, monospace"
              >
                {val}
              </text>
            </g>
          );
        })}

        {/* 1,000 ms NFR-1 target threshold */}
        <line
          x1={pad.left}
          x2={w - pad.right}
          y1={budgetY}
          y2={budgetY}
          stroke="rgb(var(--warning))"
          strokeDasharray="5 4"
          strokeWidth="1.25"
        />
        <text
          x={w - pad.right - 2}
          y={budgetY - 4}
          textAnchor="end"
          fontSize="10"
          fill="rgb(var(--warning))"
          fontFamily="IBM Plex Mono, monospace"
        >
          1000 ms budget
        </text>

        {p95Pts.length >= 2 && (
          <polyline
            fill="none"
            stroke="rgb(var(--primary))"
            strokeWidth="2"
            strokeLinejoin="round"
            points={p95Pts.join(' ')}
          />
        )}
        {avgPts.length >= 2 && (
          <polyline
            fill="none"
            stroke="rgb(var(--plot-line))"
            strokeWidth="2"
            strokeLinejoin="round"
            points={avgPts.join(' ')}
          />
        )}

        {buckets.map((b, i) => (
          <g key={b.bucketStartMs}>
            {b.avgInferenceMs !== null && (
              <circle cx={xOf(i)} cy={yOf(b.avgInferenceMs)} r="3" fill="rgb(var(--plot-line))" />
            )}
            {b.p95InferenceMs !== null && (
              <circle cx={xOf(i)} cy={yOf(b.p95InferenceMs)} r="3" fill="rgb(var(--primary))" />
            )}
          </g>
        ))}

        {avgPts.length === 0 && (
          <text
            x={pad.left + plotW / 2}
            y={pad.top + plotH / 2}
            textAnchor="middle"
            fontSize="12"
            fill="rgb(var(--muted))"
          >
            Waiting for completed inference events in this window
          </text>
        )}

        <text x={pad.left} y={h - 6} fontSize="10" fill="rgb(var(--muted))" fontFamily="IBM Plex Mono, monospace">
          {firstLabel}
        </text>
        <text
          x={w - pad.right}
          y={h - 6}
          textAnchor="end"
          fontSize="10"
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Mono, monospace"
        >
          {lastLabel}
        </text>
      </svg>
      <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full bg-plot-line" aria-hidden /> Avg inference (ms)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2.5 rounded-full bg-primary" aria-hidden /> p95 inference (ms)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3 bg-warning" aria-hidden /> NFR-1 target (1,000 ms)
        </span>
      </div>
    </div>
  );
}

/**
 * Live ML training epoch loss curve rendered whenever a real `ml/` training run streams epochs.
 */
export function TrainingLossChart({ run }: { run: TrainingRunSummary }) {
  const w = 640;
  const h = 160;
  const pad = { top: 12, right: 16, bottom: 24, left: 48 };
  const plotW = w - pad.left - pad.right;
  const plotH = h - pad.top - pad.bottom;

  const vals = run.history.flatMap((p) => [p.trainNll, p.valNll]);
  const minY = vals.length ? Math.min(...vals) : -3;
  const maxY = vals.length ? Math.max(...vals) : 0;
  const spanY = Math.max(0.1, maxY - minY);

  const xOf = (idx: number) =>
    pad.left + (run.history.length > 1 ? (idx / (run.history.length - 1)) * plotW : plotW / 2);
  const yOf = (v: number) => pad.top + plotH - ((v - minY) / spanY) * plotH;

  const trainPts = run.history.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.trainNll).toFixed(1)}`).join(' ');
  const valPts = run.history.map((p, i) => `${xOf(i).toFixed(1)},${yOf(p.valNll).toFixed(1)}`).join(' ');

  return (
    <div className="flex flex-col gap-3 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div>
          <span className="font-semibold">{run.modelId}</span>{' '}
          <span className="font-mono text-xs text-muted">({run.runId})</span>
        </div>
        <div className="font-mono text-xs text-muted">
          Epoch {run.latestEpoch}/{run.totalEpochs} ({run.progressPct.toFixed(1)}%) · val NLL{' '}
          {run.latestValNll.toFixed(3)} · best {run.bestValNll.toFixed(3)}
        </div>
      </div>
      <div
        role="progressbar"
        aria-label={`Training progress ${run.progressPct}%`}
        aria-valuenow={Math.round(run.progressPct)}
        aria-valuemin={0}
        aria-valuemax={100}
        className="h-2 w-full overflow-hidden rounded-full bg-surface2"
      >
        <div className="h-full bg-primary transition-all" style={{ width: `${Math.min(100, run.progressPct)}%` }} />
      </div>
      <svg
        role="img"
        aria-label={`Training and validation NLL for ${run.modelId}`}
        viewBox={`0 0 ${w} ${h}`}
        className="h-auto w-full select-none"
      >
        <line x1={pad.left} x2={w - pad.right} y1={pad.top} y2={pad.top} stroke="rgb(var(--plot-grid))" />
        <line
          x1={pad.left}
          x2={w - pad.right}
          y1={pad.top + plotH}
          y2={pad.top + plotH}
          stroke="rgb(var(--plot-grid))"
        />
        <text
          x={pad.left - 6}
          y={pad.top + 4}
          textAnchor="end"
          fontSize="10"
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Mono, monospace"
        >
          {maxY.toFixed(2)}
        </text>
        <text
          x={pad.left - 6}
          y={pad.top + plotH + 4}
          textAnchor="end"
          fontSize="10"
          fill="rgb(var(--muted))"
          fontFamily="IBM Plex Mono, monospace"
        >
          {minY.toFixed(2)}
        </text>
        {run.history.length >= 2 && (
          <>
            <polyline fill="none" stroke="rgb(var(--plot-line))" strokeWidth="2" points={trainPts} />
            <polyline fill="none" stroke="rgb(var(--success))" strokeWidth="2" points={valPts} />
          </>
        )}
        {run.history.map((p, i) => (
          <g key={`${p.epoch}-${i}`}>
            <circle cx={xOf(i)} cy={yOf(p.trainNll)} r="2.5" fill="rgb(var(--plot-line))" />
            <circle cx={xOf(i)} cy={yOf(p.valNll)} r="2.5" fill="rgb(var(--success))" />
          </g>
        ))}
      </svg>
    </div>
  );
}
