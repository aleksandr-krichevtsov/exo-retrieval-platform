import type { UseQueryResult } from '@tanstack/react-query';
import type { ModelVersion, Parameter, Result, SpectrumDetail, User } from '@/api/types';
import { Alert } from '@/components/ui/alert';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { SpectrumPlot } from '@/components/ui/spectrum-plot';
import { Tabs } from '@/components/ui/tabs';
import { useMediaQuery } from '@/lib/use-media-query';
import { formatNumber } from '@/lib/utils';
import { ParameterTable } from './parameter-table';
import { ProvenancePanel } from './provenance-panel';
import { ReliabilityPanel } from './reliability-panel';

interface Props {
  result: Result;
  parameters?: Parameter[];
  model?: ModelVersion;
  /** Input spectrum; not passed on the public page (guests do not see uploads). */
  spectrum?: UseQueryResult<SpectrumDetail>;
  owner?: User;
}

/**
 * Until the surrogate model is trained, the inference service is a stub that returns placeholder values; such results
 * carry the software version "stub-…" in their provenance and are marked on the page, so nobody takes them for science.
 */
export function StubNotice({ result }: { result: Result }) {
  if (!result.provenance.softwareVersion.startsWith('stub-')) return null;
  return (
    <Alert tone="info" title="Placeholder values">
      This result was computed by the inference stub ({result.provenance.softwareVersion}) while the model is being
      trained. The numbers show how the platform works; they are not a scientific result.
    </Alert>
  );
}

/** Warning of a flagged result (UX spec, Figure 8): the reason and the next step. */
export function FlagWarning({ result }: { result: Result }) {
  if (result.isInDistribution) return null;
  return (
    <Alert tone="warning" title="Treat this result with caution">
      The input differs from the data the model was trained on (distance score {formatNumber(result.oodScore)}
      {result.oodThreshold !== undefined ? `, threshold ${result.oodThreshold.toFixed(1)}` : ''}), so the intervals
      below may be too narrow. Run a full nested-sampling retrieval before you use these values.
    </Alert>
  );
}

function SpectrumPanel({ spectrum }: { spectrum: UseQueryResult<SpectrumDetail> }) {
  return (
    <Panel
      title="Input spectrum"
      aside={spectrum.data ? `${spectrum.data.bins} wavelength bins, error bars show 1σ` : undefined}
    >
      <div className="p-4 sm:p-5">
        {spectrum.isPending && <Skeleton className="h-48 w-full rounded-control" />}
        {spectrum.isError && (
          <p className="text-sm text-muted">The input spectrum could not be loaded: {spectrum.error.message}</p>
        )}
        {spectrum.data && (
          <SpectrumPlot points={spectrum.data.points} caption={`Input spectrum ${spectrum.data.fileName}`} />
        )}
      </div>
    </Panel>
  );
}

/**
 * Body of the result page (UX spec, Figure 7): parameters and input spectrum on the left, reliability and
 * provenance on the right, in about 3:2 on wide screens (from 90em). Narrower screens show the same panels in one
 * column; phones and small tablets use the tabs Parameters / Spectrum / Provenance.
 */
export function ResultView({ result, parameters, model, spectrum, owner }: Props) {
  const wide = useMediaQuery('(min-width: 90em)');
  // A foldable phone opened flat reports two screen segments: then the two columns go one on each segment
  // (styles.css, .fold-split) instead of tabs. Built to the Viewport Segments API; not tried on a real device.
  const folded = useMediaQuery('(horizontal-viewport-segments: 2)');
  const tabs = !useMediaQuery('(min-width: 64em)') && !folded;
  const params = (
    <Panel title="Parameters" aside="Median and credible intervals of the posterior">
      <ParameterTable values={result.parameters} parameters={parameters} />
    </Panel>
  );
  const reliability = <ReliabilityPanel result={result} />;
  const provenance = <ProvenancePanel result={result} model={model} spectrum={spectrum?.data} owner={owner} />;
  const plot = spectrum ? <SpectrumPanel spectrum={spectrum} /> : null;

  if (tabs)
    return (
      <Tabs
        label="Parts of the result"
        items={[
          {
            value: 'parameters',
            label: 'Parameters',
            content: [<div key="p">{params}</div>, <div key="r">{reliability}</div>],
          },
          ...(plot ? [{ value: 'spectrum', label: 'Spectrum', content: plot }] : []),
          { value: 'provenance', label: 'Provenance', content: provenance },
        ]}
      />
    );
  return (
    <div
      className={folded ? 'fold-split' : wide ? 'grid grid-cols-[3fr_2fr] items-start gap-5' : 'flex flex-col gap-5'}
    >
      <div className="flex min-w-0 flex-col gap-5">
        {params}
        {plot}
      </div>
      <div className="flex min-w-0 flex-col gap-5">
        {reliability}
        {provenance}
      </div>
    </div>
  );
}
