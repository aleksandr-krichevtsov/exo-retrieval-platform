import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { useEffect } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { catalogApi, registryApi } from '@/api/endpoints';
import { Logo } from '@/components/layout/logo';
import { PageHeader } from '@/components/layout/page-header';
import { ThemeSwitch } from '@/components/layout/theme-switch';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ReliabilityChip } from '@/components/ui/chip';
import { PageSkeleton } from '@/components/ui/skeleton';
import { keys, useParameters } from '@/features/results/queries';
import { FlagWarning, ResultView, StubNotice } from '@/features/results/result-view';

/** Public result page (UX spec, Section 4): read without an account, without the sidebar. */
export function PublicResultPage() {
  const { publicId = '' } = useParams();
  const result = useQuery({ queryKey: keys.publicResult(publicId), queryFn: () => registryApi.publicResult(publicId) });
  const params = useParameters();
  const model = useQuery({
    queryKey: ['public-model', result.data?.modelVersionId],
    queryFn: () => catalogApi.modelVersion(result.data!.modelVersionId),
    enabled: !!result.data,
    staleTime: 10 * 60_000,
  });
  useEffect(() => {
    if (result.isError) document.title = 'Result not available · Exo Retrieval';
  }, [result.isError]);
  const notFound = result.error instanceof ApiError && result.error.status === 404;
  return (
    <div className="min-h-dvh">
      <header className="flex items-center justify-between gap-3 safe-px border-b border-border bg-surface py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Link to="/" className="text-text no-underline" aria-label="Exo Retrieval, start page">
          <Logo />
        </Link>
        <ThemeSwitch compact />
      </header>
      <main id="main" className="safe-px mx-auto flex max-w-[90rem] flex-col gap-5 py-6 lg:px-9">
        {result.isPending && <PageSkeleton label="Loading the result" />}
        {result.isError && (
          <>
            <PageHeader title={notFound ? 'This result is not available' : 'The result could not be loaded'} />
            <Alert
              tone="danger"
              title={notFound ? 'The link may be wrong, or the result is not public.' : result.error.message}
            >
              {!notFound && (
                <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void result.refetch()}>
                  <RotateCcw aria-hidden /> Retry
                </Button>
              )}
            </Alert>
          </>
        )}
        {result.data && (
          <>
            <PageHeader
              title={`Result ${publicId}`}
              description="Public result from the Exo Retrieval registry: retrieved atmospheric parameters with credible intervals."
              badge={<ReliabilityChip inDistribution={result.data.isInDistribution} />}
            />
            <FlagWarning result={result.data} />
            <StubNotice result={result.data} />
            <ResultView result={result.data} parameters={params.data} model={model.data} />
          </>
        )}
      </main>
    </div>
  );
}
