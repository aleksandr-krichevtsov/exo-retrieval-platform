import { useQuery } from '@tanstack/react-query';
import { Layers, Plus, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { retrievalApi } from '@/api/endpoints';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { JobStatusChip } from '@/components/ui/chip';
import { EmptyState } from '@/components/ui/empty-state';
import { Panel } from '@/components/ui/panel';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { keys } from '@/features/results/queries';
import { batchStatus } from '@/features/retrieval/batch-upload';
import { usePollWindow } from '@/lib/use-poll-window';
import { formatDate } from '@/lib/utils';

/** Batches (UX spec, Section 4; BA K1, NFR-2): own batches with their progress. */
export function BatchesPage() {
  const polling = usePollWindow();
  const batches = useQuery({
    queryKey: keys.batches,
    queryFn: retrievalApi.batches,
    refetchInterval: (q) => (polling && q.state.data?.some((b) => b.jobsOpen > 0) ? 3000 : false),
  });
  const items = batches.data ?? [];
  return (
    <>
      <PageHeader
        title="Batches"
        crumbs="Batches"
        description="Many spectra in one run, for example a whole survey. Each spectrum becomes one result in My results."
        actions={
          <Button asChild>
            <Link to="/batches/new">
              <Plus aria-hidden /> New batch
            </Link>
          </Button>
        }
      />
      <Panel
        title="Your batches"
        aside={batches.data ? `${items.length} batch${items.length === 1 ? '' : 'es'}` : undefined}
      >
        {batches.isPending && <TableSkeleton label="Loading your batches" />}
        {batches.isError && (
          <div className="p-4 sm:p-5">
            <Alert tone="danger" title="Your batches could not be loaded">
              <p>{batches.error.message}</p>
              <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void batches.refetch()}>
                <RotateCcw aria-hidden /> Retry
              </Button>
            </Alert>
          </div>
        )}
        {batches.data && items.length === 0 && (
          <EmptyState
            icon={<Layers />}
            title="No batches yet"
            action={
              <Button asChild>
                <Link to="/batches/new">Upload your first batch</Link>
              </Button>
            }
          >
            A batch runs a retrieval for every spectrum you upload together.
          </EmptyState>
        )}
        {!polling && items.some((b) => b.jobsOpen > 0) && (
          <p className="border-b border-border px-4 py-2.5 text-[0.8125rem] text-muted sm:px-5">
            The progress is no longer refreshed automatically.{' '}
            <button
              type="button"
              className="font-semibold text-primary underline"
              onClick={() => void batches.refetch()}
            >
              Refresh now
            </button>
          </p>
        )}
        {items.length > 0 && (
          <>
            <ul className="flex flex-col md:hidden" aria-label="Your batches">
              {items.map((b) => (
                <li key={b.id} className="border-b border-border last:border-b-0">
                  <Link
                    to={`/batches/${b.id}`}
                    className="flex flex-col gap-2 px-4 py-3 text-text no-underline hover:bg-surface2"
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="font-medium text-primary">{b.label}</span>
                      <JobStatusChip status={batchStatus(b)} />
                    </span>
                    <span className="text-[0.8125rem] text-muted">
                      {formatDate(b.submittedAt)} ·{' '}
                      {b.jobsTotal === 0 ? (
                        'Already processed (no new jobs)'
                      ) : (
                        <>
                          <span className="num font-mono text-text">{b.jobsSucceeded}</span> of{' '}
                          <span className="num font-mono text-text">{b.jobsTotal}</span> done
                          {b.jobsFailed > 0 && `, ${b.jobsFailed} failed`}
                        </>
                      )}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <div className="hidden md:block">
              <Table>
                <caption className="sr-only">Your batches</caption>
                <thead>
                  <tr>
                    <Th scope="col">Batch</Th>
                    <Th scope="col">Submitted</Th>
                    <Th scope="col">State</Th>
                    <Th scope="col" className="text-right">
                      Spectra
                    </Th>
                    <Th scope="col" className="text-right">
                      Done
                    </Th>
                    <Th scope="col" className="text-right">
                      Failed
                    </Th>
                    <Th scope="col" className="text-right">
                      Waiting
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((b) => (
                    <tr key={b.id} className="hover:bg-surface2">
                      <Td>
                        <Link to={`/batches/${b.id}`}>{b.label}</Link>
                      </Td>
                      <Td className="whitespace-nowrap text-muted">{formatDate(b.submittedAt)}</Td>
                      <Td>
                        <JobStatusChip status={batchStatus(b)} />
                        {b.jobsTotal === 0 && <span className="ml-2 text-[0.75rem] text-muted">Already processed</span>}
                      </Td>
                      <Td className="num text-right font-mono">{b.jobsTotal}</Td>
                      <Td className="num text-right font-mono">{b.jobsSucceeded}</Td>
                      <Td className="num text-right font-mono">{b.jobsFailed}</Td>
                      <Td className="num text-right font-mono">{b.jobsOpen}</Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            </div>
          </>
        )}
      </Panel>
    </>
  );
}
