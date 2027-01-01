import { Copy } from 'lucide-react';
import type { ReactNode } from 'react';
import type { ModelVersion, Result, SpectrumDetail, User } from '@/api/types';
import { Button } from '@/components/ui/button';
import { VisibilityChip } from '@/components/ui/chip';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { modelLabel, trainingDataLabel } from '@/lib/labels';
import { formatDay, formatDuration, formatUtc, shortHash } from '@/lib/utils';
import { toast } from '@/stores/toast';
import { provenanceJson } from './provenance-json';

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error('Could not copy', 'Select the text and copy it by hand.');
  }
}

/** Provenance panel (UX spec, Figure 7). Stub values are marked by the software version (stub-…). */
export function ProvenancePanel({
  result,
  model,
  spectrum,
  owner,
}: {
  result: Result;
  model?: ModelVersion;
  spectrum?: SpectrumDetail;
  /** The signed-in owner; shown as "Started by". Not shown to others or on public pages. */
  owner?: User;
}) {
  const p = result.provenance;
  const rows: [string, ReactNode][] = [
    [
      'Spectrum file',
      <span key="s" className="flex flex-wrap items-center gap-x-1.5">
        {spectrum && <span className="break-all font-mono">{spectrum.fileName} ·</span>}
        <span className="font-mono" title={p.spectrumSha256}>
          sha256 {shortHash(p.spectrumSha256)}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Copy the spectrum checksum"
          onClick={() => void copy(p.spectrumSha256, 'Checksum')}
        >
          <Copy aria-hidden />
        </Button>
      </span>,
    ],
    [
      'Target',
      p.targetName ? (
        <span key="t">{p.targetName}</span>
      ) : (
        <span key="t" className="text-muted">
          not given
        </span>
      ),
    ],
    ['Source', <span key="o">{p.spectrumSource}</span>],
    ['Reduction pipeline', <span key="l">{p.reductionPipeline}</span>],
    [
      'Model',
      model ? (
        <span key="m">
          {modelLabel(model)} ·{' '}
          {model.calibrationPassed ? 'passed calibration report' : 'calibration report not passed'}
        </span>
      ) : (
        <Skeleton key="m" className="w-40" />
      ),
    ],
    ['Training data', model ? <span key="d">{trainingDataLabel(model)}</span> : <Skeleton key="d" className="w-48" />],
    [
      'Run',
      <span key="r" className="font-mono">
        {formatUtc(p.activityStartedAt)} · {formatDuration(p.activityStartedAt, p.activityEndedAt)} ·{' '}
        {p.softwareVersion}
      </span>,
    ],
    ...(owner ? ([['Started by', owner.fullName]] as [string, ReactNode][]) : []),
    [
      'Visibility',
      <span key="v" className="flex flex-wrap items-center gap-2">
        <VisibilityChip visibility={result.visibility} />
        {result.sharedAt && <span className="text-[0.8125rem] text-muted">since {formatDay(result.sharedAt)}</span>}
        {result.publicIdentifier && result.visibility === 'public' && (
          <a href={`/public/${encodeURIComponent(result.publicIdentifier)}`} className="text-[0.8125rem]">
            Public page
          </a>
        )}
      </span>,
    ],
  ];
  return (
    <Panel
      title="Provenance"
      aside={
        <button
          type="button"
          className="inline-flex min-h-touch items-center font-medium text-primary underline"
          onClick={() => void copy(JSON.stringify(provenanceJson(result, model, spectrum), null, 2), 'Provenance')}
        >
          Copy as JSON
        </button>
      }
    >
      <dl className="flex flex-col px-4 py-1 sm:px-5">
        {rows.map(([k, v]) => (
          <div
            key={k}
            className="grid grid-cols-1 gap-0.5 border-b border-border py-2 last:border-b-0 sm:grid-cols-[8.5rem_1fr] sm:items-center"
          >
            <dt className="text-[0.8125rem] text-muted">{k}</dt>
            <dd className="flex min-h-9 min-w-0 items-center text-sm [overflow-wrap:anywhere]">{v}</dd>
          </div>
        ))}
      </dl>
    </Panel>
  );
}
