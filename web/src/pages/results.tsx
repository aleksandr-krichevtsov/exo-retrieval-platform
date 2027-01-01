import { ArrowDownUp, Inbox, RotateCcw, Upload } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { MyResultsFilter } from '@/api/types';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ReliabilityChip, VisibilityChip } from '@/components/ui/chip';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Select } from '@/components/ui/field';
import { Pagination } from '@/components/ui/pagination';
import { Panel } from '@/components/ui/panel';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, Td, Th } from '@/components/ui/table';
import { parameterLabel, useMyResults, useParameters } from '@/features/results/queries';
import { formatDate, formatNumber } from '@/lib/utils';

const PAGE = 20;
type Reliability = 'all' | 'in' | 'unusual';

/** My results (UX spec S3 step 2): own results; reliability filter, order and paging on the server. */
export function ResultsPage() {
  const params = useParameters();
  const [reliability, setReliability] = useState<Reliability>('all');
  const [order, setOrder] = useState<MyResultsFilter['order']>('newest');
  const [page, setPage] = useState(1);
  const filter: MyResultsFilter = {
    inDistribution: reliability === 'all' ? undefined : reliability === 'in',
    order,
    limit: PAGE,
    offset: (page - 1) * PAGE,
  };
  const results = useMyResults(filter);
  const items = results.data?.items ?? [];
  const total = results.data?.total ?? 0;
  const firstParam = params.data?.[0]?.id;
  // The bar appears with the first answer and then stays, so a choice in it never loses the focus.
  const [answered, setAnswered] = useState(false);
  if (!answered && (results.data || results.isError)) setAnswered(true);
  // Nothing to filter or sort yet: a first-time user sees only the way to the upload (usability test, UP-01).
  // While the next answer loads, `data` is still that of the previous filter and says nothing about all results.
  const nothingYet = !!results.data && !results.isPlaceholderData && total === 0 && reliability === 'all';

  return (
    <>
      <PageHeader
        title="My results"
        crumbs="My results"
        description="Results of your retrievals. Private until you share them with the registry."
        actions={
          <Button asChild>
            <Link to="/retrieve">
              <Upload aria-hidden /> Upload a spectrum
            </Link>
          </Button>
        }
      />
      <Panel title="Results" aside={results.data ? `${total} result${total === 1 ? '' : 's'}` : undefined}>
        {answered && !nothingYet && (
          <div className="flex flex-col gap-3 border-b border-border p-4 sm:flex-row sm:items-end sm:px-5">
            <div className="sm:w-56">
              <Field label="Reliability">
                {({ id }) => (
                  <Select
                    id={id}
                    value={reliability}
                    onChange={(e) => {
                      setReliability(e.target.value as Reliability);
                      setPage(1);
                    }}
                  >
                    <option value="all">All results</option>
                    <option value="in">In distribution</option>
                    <option value="unusual">Unusual input</option>
                  </Select>
                )}
              </Field>
            </div>
            <Button
              variant="secondary"
              onClick={() => {
                setOrder((o) => (o === 'newest' ? 'oldest' : 'newest'));
                setPage(1);
              }}
              aria-label={`Sort by date: ${order === 'newest' ? 'newest' : 'oldest'} first. Change the order`}
            >
              <ArrowDownUp aria-hidden /> {order === 'newest' ? 'Newest first' : 'Oldest first'}
            </Button>
          </div>
        )}

        {(results.isPending || (results.isPlaceholderData && total === 0)) && (
          <TableSkeleton label="Loading your results" />
        )}
        {results.isError && (
          <div className="p-4 sm:p-5">
            <Alert tone="danger" title="Your results could not be loaded">
              <p>{results.error.message}</p>
              <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void results.refetch()}>
                <RotateCcw aria-hidden /> Retry
              </Button>
            </Alert>
          </div>
        )}
        {nothingYet && (
          <EmptyState
            icon={<Inbox />}
            title="No results yet"
            action={
              <Button asChild>
                <Link to="/retrieve">Upload your first spectrum</Link>
              </Button>
            }
          >
            Upload a CSV file with one transit spectrum; the result will appear here.
          </EmptyState>
        )}
        {results.data && !results.isPlaceholderData && total === 0 && reliability !== 'all' && (
          <EmptyState
            icon={<Inbox />}
            title="No results match this filter"
            action={
              <Button variant="secondary" onClick={() => setReliability('all')}>
                Show all results
              </Button>
            }
          >
            None of your results is marked {reliability === 'in' ? 'In distribution' : 'Unusual input'}.
          </EmptyState>
        )}

        {items.length > 0 && (
          <div aria-busy={results.isFetching}>
            <ul className="flex flex-col md:hidden" aria-label="Your results">
              {items.map((r) => {
                const v = r.parameters.find((p) => p.parameterId === firstParam);
                return (
                  <li key={r.id} className="border-b border-border last:border-b-0">
                    <Link
                      to={`/results/${r.id}`}
                      className="flex flex-col gap-2 px-4 py-3 text-text no-underline hover:bg-surface2"
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="font-mono text-sm text-primary">{r.id.slice(0, 8)}</span>
                        <span className="text-[0.8125rem] text-muted">{formatDate(r.createdAt)}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <ReliabilityChip inDistribution={r.isInDistribution} />
                        <VisibilityChip visibility={r.visibility} />
                      </span>
                      {v && firstParam && (
                        <span className="text-[0.8125rem] text-muted">
                          {parameterLabel(params.data, firstParam)}:{' '}
                          <span className="num font-mono text-text">{formatNumber(v.median)}</span>
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
            <div className="hidden md:block">
              <Table>
                <caption className="sr-only">Your results</caption>
                <thead>
                  <tr>
                    <Th scope="col">Result</Th>
                    <Th scope="col">Created</Th>
                    <Th scope="col">Reliability</Th>
                    <Th scope="col">Visibility</Th>
                    <Th scope="col" className="text-right">
                      {firstParam ? parameterLabel(params.data, firstParam) : 'First parameter'}
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => {
                    const v = r.parameters.find((p) => p.parameterId === firstParam);
                    return (
                      <tr key={r.id} className="hover:bg-surface2">
                        <Td>
                          <Link to={`/results/${r.id}`} className="font-mono">
                            {r.id.slice(0, 8)}
                          </Link>
                        </Td>
                        <Td className="whitespace-nowrap text-muted">{formatDate(r.createdAt)}</Td>
                        <Td>
                          <ReliabilityChip inDistribution={r.isInDistribution} />
                        </Td>
                        <Td>
                          <VisibilityChip visibility={r.visibility} />
                        </Td>
                        <Td className="num text-right font-mono">{v ? formatNumber(v.median) : '—'}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
            </div>
            <div className="flex flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <span className="text-[0.8125rem] text-muted">
                {total} results · showing {filter.offset + 1} to {filter.offset + items.length}
              </span>
              <Pagination page={page} pages={Math.ceil(total / PAGE)} onPage={setPage} label="Pages of your results" />
            </div>
          </div>
        )}
      </Panel>
    </>
  );
}
