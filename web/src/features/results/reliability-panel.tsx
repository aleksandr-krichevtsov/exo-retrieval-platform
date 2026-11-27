import { ExternalLink } from 'lucide-react';
import type { Result } from '@/api/types';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { formatNumber } from '@/lib/utils';

/** Documentation of TauREx 3, the classical nested-sampling retrieval used as the reference in this project (checked 24.11.2026). */
export const NESTED_SAMPLING_GUIDE = 'https://taurex3.readthedocs.io/en/latest/';

/** Reliability panel (UX spec, Figures 7 and 8): the distance score next to the threshold that decided the flag. */
export function ReliabilityPanel({ result }: { result: Result }) {
  const score = <span className="num font-mono">{formatNumber(result.oodScore)}</span>;
  const threshold =
    result.oodThreshold !== undefined ? <span className="num font-mono">{result.oodThreshold.toFixed(1)}</span> : null;
  return (
    <Panel title="Reliability">
      <div className="flex flex-col gap-3 p-4 text-sm sm:p-5">
        <p>
          {result.isInDistribution
            ? 'The input is similar to the training data.'
            : 'The input differs from the training data.'}{' '}
          Distance score {score}
          {threshold ? <>, threshold {threshold}</> : <> (the threshold of this run was not recorded)</>}.
        </p>
        {!result.isInDistribution && (
          <Button asChild variant="secondary" className="self-start">
            <a href={NESTED_SAMPLING_GUIDE} target="_blank" rel="noreferrer">
              How to run nested sampling <ExternalLink aria-hidden />
              <span className="sr-only">(TauREx 3 documentation, opens in a new tab)</span>
            </a>
          </Button>
        )}
        <p className="text-[0.8125rem] text-muted">
          The flag compares the spectrum with the data the model has seen. It does not prove that a result is correct.
        </p>
      </div>
    </Panel>
  );
}
