import { useQuery } from '@tanstack/react-query';
import { RotateCcw } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { retrievalApi } from '@/api/endpoints';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { JobStatusChip } from '@/components/ui/chip';
import { Panel } from '@/components/ui/panel';
import { PageSkeleton } from '@/components/ui/skeleton';
import { isUuid } from '@/features/results/queries';
import { formatDate } from '@/lib/utils';
import { batchStatus } from '@/features/retrieval/batch-upload';
import { usePollWindow } from '@/lib/use-poll-window';

/** Progress of one batch (UX spec, component library: "Batch is running. 180 of 200 spectra are done."). */
export function BatchDetailPage() {
  const { id = '' } = useParams();
  const valid = isUuid(id);
  const polling = usePollWindow();
  const batch = useQuery({
    queryKey: ['batch', id],
    queryFn: () => retrievalApi.batch(id),
    enabled: valid,
    refetchInterval: (q) => (polling && (q.state.data?.jobsOpen ?? 1) > 0 ? 2000 : false),
  });
  const crumbs = (
    <>
      <Link to="/batches">Batches</Link> / {batch.data?.label ?? 'Batch'}
    </>
  );
  const notFound = !valid || (batch.error instanceof ApiError && batch.error.status === 404);
  if (notFound)
    return (
      <>
        <PageHeader title="Batch not found" crumbs={crumbs} />
        <Alert tone="danger" title="This batch does not exist or is not yours">
          Open it from the list of <Link to="/batches">your batches</Link>.
        </Alert>
      </>
    );
  if (batch.isPending) return <PageSkeleton label="Loading the batch" />;
  if (batch.isError)
    return (
      <>
        <PageHeader title="Batch" crumbs={crumbs} />
        <Alert tone="danger" title="The batch could not be loaded">
          <p>{batch.error.message}</p>
          <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void batch.refetch()}>
            <RotateCcw aria-hidden /> Retry
          </Button>
        </Alert>
      </>
    );

  const b = batch.data;
  const alreadyProcessed = b.jobsTotal === 0;
  const finished = b.jobsSucceeded + b.jobsFailed;
  const pct = b.jobsTotal ? Math.round((finished / b.jobsTotal) * 100) : 100;
  const status = batchStatus(b);
  return (
    <>
      <PageHeader
        title={b.label}
        crumbs={crumbs}
        description={`Submitted ${formatDate(b.submittedAt)}`}
        badge={<JobStatusChip status={status} />}
      />
      {alreadyProcessed ? (
        <Alert tone="info" title="All spectra were already processed">
          Every spectrum in this batch already has a result for this model version, so no new jobs were queued.{' '}
          <Link to="/results" className="font-semibold underline">
            Open existing results
          </Link>
          .
        </Alert>
      ) : status === 'running' ? (
        <Alert tone="info" title="Batch is running">
          {finished} of {b.jobsTotal} spectra are done. You can leave this page; the results appear in My results as
          they finish.
          {!polling && (
            <>
              {' '}
              The progress is no longer refreshed automatically.{' '}
              <button type="button" className="font-semibold underline" onClick={() => void batch.refetch()}>
                Refresh now
              </button>
            </>
          )}
        </Alert>
      ) : (
        <Alert
          tone={b.jobsFailed ? 'warning' : 'success'}
          title={b.jobsFailed ? 'Batch finished with failures' : 'Batch finished'}
        >
          {b.jobsSucceeded} of {b.jobsTotal} spectra have a result
          {b.jobsFailed ? `; ${b.jobsFailed} failed and can be run again one by one from New retrieval` : ''}.
        </Alert>
      )}
      <Panel title="Progress">
        <div className="flex flex-col gap-4 p-4 sm:p-5">
          {!alreadyProcessed && (
            <div
              role="progressbar"
              aria-label="Spectra finished"
              aria-valuemin={0}
              aria-valuemax={b.jobsTotal}
              aria-valuenow={finished}
              aria-valuetext={`${finished} of ${b.jobsTotal} spectra finished`}
              className="h-2.5 w-full overflow-hidden rounded-full bg-surface2"
            >
              <div
                className="h-full bg-primary-solid transition-[width] duration-500"
                style={{ width: `${pct}%` /* computed share of finished jobs */ }}
              />
            </div>
          )}
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ['Spectra', b.jobsTotal],
              ['Done', b.jobsSucceeded],
              ['Failed', b.jobsFailed],
              ['Waiting or running', b.jobsOpen],
            ].map(([k, v]) => (
              <div key={k} className="rounded-control border border-border p-3">
                <dt className="text-[0.8125rem] text-muted">{k}</dt>
                <dd className="num font-mono text-xl">{v}</dd>
              </div>
            ))}
          </dl>
          <Button asChild variant="secondary" className="self-start">
            <Link to="/results">{alreadyProcessed ? 'Open existing results' : 'Open My results'}</Link>
          </Button>
        </div>
      </Panel>
    </>
  );
}
