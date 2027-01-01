import { zodResolver } from '@hookform/resolvers/zod';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, ArrowUpDown, Download, RotateCcw, Search, SearchX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { registryApi } from '@/api/endpoints';
import type { Result } from '@/api/types';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ReliabilityChip, VisibilityChip } from '@/components/ui/chip';
import { Checkbox as Check } from '@/components/ui/checkbox';
import { EmptyState } from '@/components/ui/empty-state';
import { Field, Input, Select } from '@/components/ui/field';
import { Pagination } from '@/components/ui/pagination';
import { Panel } from '@/components/ui/panel';
import { TableSkeleton } from '@/components/ui/skeleton';
import { Table, Th } from '@/components/ui/table';
import { ExportDialog } from '@/features/registry/export-dialog';
import { RegistryRow } from '@/features/registry/registry-row';
import {
  describeEmpty,
  emptyFilter,
  filterSchema,
  isFiltered,
  toQuery,
  type FilterValues,
} from '@/features/registry/filter-schema';
import { parameterLabel, useModelVersions, useParameters } from '@/features/results/queries';
import { modelLabel, resultLabel } from '@/lib/labels';
import { cn, formatDay, formatNumber } from '@/lib/utils';

const PAGE = 20;
const SORT_COLUMNS = ['result', 'model', 'reliability', 'median', 'visibility', 'sharedAt'] as const;
type SortColumn = (typeof SORT_COLUMNS)[number];
type SortDir = 'asc' | 'desc';

function readSortFromParams(sp: URLSearchParams): { sortBy: SortColumn; sortDir: SortDir } {
  const rawCol = sp.get('sort');
  const sortBy: SortColumn = (SORT_COLUMNS as readonly string[]).includes(rawCol ?? '')
    ? (rawCol as SortColumn)
    : 'sharedAt';
  const rawDir = sp.get('dir');
  const sortDir: SortDir = rawDir === 'asc' || rawDir === 'desc' ? rawDir : 'desc';
  return { sortBy, sortDir };
}

function readFilterFromParams(sp: URLSearchParams): FilterValues {
  const raw = {
    q: sp.get('q') ?? '',
    target: sp.get('target') ?? '',
    modelVersionId: sp.get('model') ?? '',
    reliability: (sp.get('reliability') ?? 'any') as FilterValues['reliability'],
    parameterId: sp.get('param') ?? '',
    min: sp.get('min') ?? '',
    max: sp.get('max') ?? '',
  };
  const parsed = filterSchema.safeParse(raw);
  return parsed.success ? parsed.data : emptyFilter();
}

function readPageFromParams(sp: URLSearchParams): number {
  const n = Number(sp.get('page'));
  return Number.isInteger(n) && n >= 1 ? n : 1;
}

function buildSearchParams(
  f: FilterValues,
  page: number,
  defaultParam: string,
  sortBy: SortColumn,
  sortDir: SortDir,
): URLSearchParams {
  const next = new URLSearchParams();
  if (f.q) next.set('q', f.q);
  if (f.target) next.set('target', f.target);
  if (f.modelVersionId) next.set('model', f.modelVersionId);
  if (f.reliability !== 'any') next.set('reliability', f.reliability);
  if (f.parameterId && (f.parameterId !== defaultParam || f.min || f.max)) next.set('param', f.parameterId);
  if (f.min) next.set('min', f.min);
  if (f.max) next.set('max', f.max);
  if (page > 1) next.set('page', String(page));
  if (sortBy !== 'sharedAt' || sortDir !== 'desc') {
    next.set('sort', sortBy);
    next.set('dir', sortDir);
  }
  return next;
}

/** Registry (UC-2, UX spec S2, Figures 10–12): search shared results, select, export. */
export function RegistryPage() {
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const params = useParameters();
  const models = useModelVersions();
  const defaultParam = params.data?.[0] ? String(params.data[0].id) : '';
  const initialFilter = useMemo(() => readFilterFromParams(searchParams), [searchParams]);
  const form = useForm<FilterValues>({
    resolver: zodResolver(filterSchema),
    mode: 'onTouched',
    defaultValues: initialFilter,
  });
  const { errors } = form.formState;
  const initialSort = useMemo(() => readSortFromParams(searchParams), [searchParams]);
  const [filter, setFilter] = useState<FilterValues>(initialFilter);
  const [page, setPage] = useState<number>(() => readPageFromParams(searchParams));
  const [sortBy, setSortBy] = useState<SortColumn>(initialSort.sortBy);
  const [sortDir, setSortDir] = useState<SortDir>(initialSort.sortDir);
  const [selected, setSelected] = useState<Map<string, Result>>(new Map());
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (defaultParam && !form.getValues('parameterId')) {
      form.setValue('parameterId', defaultParam);
      setFilter((f) => ({ ...f, parameterId: defaultParam }));
    }
  }, [defaultParam, form]);

  // Keep filters, page and sort order in the URL so returning from a result detail preserves the view (DEF-037).
  useEffect(() => {
    const next = buildSearchParams(filter, page, defaultParam, sortBy, sortDir);
    if (next.toString() !== searchParams.toString()) {
      setSearchParams(next, { replace: true });
    }
  }, [filter, page, defaultParam, sortBy, sortDir, searchParams, setSearchParams]);

  // The table and the counter follow the filters while the curator types (S2 step 1); invalid values wait.
  const values = form.watch();
  const key = JSON.stringify(values);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const parsed = filterSchema.safeParse(values);
      if (!parsed.success) {
        void form.trigger();
        return;
      }
      if (JSON.stringify(parsed.data) !== JSON.stringify(filter)) {
        setFilter(parsed.data);
        setPage(1);
        setSelected(new Map());
      }
    }, 300);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs when the form values change
  }, [key]);

  const search = useQuery({
    queryKey: ['registry', filter, page],
    queryFn: () => registryApi.search(toQuery(filter, PAGE, (page - 1) * PAGE)),
    placeholderData: keepPreviousData,
  });
  const total = search.data?.total ?? 0;
  const shownParam = Number(filter.parameterId || defaultParam) || undefined;
  const modelName = useCallback(
    (id: string) => {
      const m = models.data?.find((x) => x.id === id);
      return m ? `${m.model} ${m.version}` : '—';
    },
    [models.data],
  );
  const items = useMemo(() => {
    const raw = search.data?.items ?? [];
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...raw].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'result') cmp = resultLabel(a).localeCompare(resultLabel(b));
      else if (sortBy === 'model') cmp = modelName(a.modelVersionId).localeCompare(modelName(b.modelVersionId));
      else if (sortBy === 'reliability') cmp = Number(a.isInDistribution) - Number(b.isInDistribution);
      else if (sortBy === 'visibility') cmp = a.visibility.localeCompare(b.visibility);
      else if (sortBy === 'median') {
        const av = a.parameters.find((x) => x.parameterId === shownParam)?.median;
        const bv = b.parameters.find((x) => x.parameterId === shownParam)?.median;
        if (av === bv) cmp = 0;
        else if (av === undefined) cmp = -1;
        else if (bv === undefined) cmp = 1;
        else cmp = av - bv;
      } else {
        cmp = (a.sharedAt ?? '').localeCompare(b.sharedAt ?? '');
      }
      return cmp !== 0 ? cmp * dir : a.id.localeCompare(b.id);
    });
  }, [search.data, sortBy, sortDir, shownParam, modelName]);

  const toggleSort = (col: SortColumn) => {
    if (sortBy === col) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(col);
      setSortDir(col === 'sharedAt' || col === 'median' ? 'desc' : 'asc');
    }
  };
  const sortIcon = (col: SortColumn) =>
    sortBy !== col ? (
      <ArrowUpDown className="size-3.5 text-muted" aria-hidden />
    ) : sortDir === 'asc' ? (
      <ArrowUp className="size-3.5 text-primary" aria-hidden />
    ) : (
      <ArrowDown className="size-3.5 text-primary" aria-hidden />
    );
  const ariaSort = (col: SortColumn): 'ascending' | 'descending' | 'none' =>
    sortBy !== col ? 'none' : sortDir === 'asc' ? 'ascending' : 'descending';

  const onPage = items.filter((r) => selected.has(r.id)).length;
  const backTo = `${location.pathname}${location.search}`;

  // Stable callback: together with the memoised rows, ticking one result re-renders only that row (Direction 3).
  const toggle = useCallback(
    (r: Result) =>
      setSelected((s) => {
        const n = new Map(s);
        if (n.has(r.id)) n.delete(r.id);
        else n.set(r.id, r);
        return n;
      }),
    [],
  );
  const togglePage = () =>
    setSelected((s) => {
      const n = new Map(s);
      const all = items.every((r) => n.has(r.id));
      items.forEach((r) => (all ? n.delete(r.id) : n.set(r.id, r)));
      return n;
    });
  const clear = () => {
    form.reset(emptyFilter(defaultParam));
    setFilter(emptyFilter(defaultParam));
    setPage(1);
    setSelected(new Map());
  };
  const p = params.data?.find((x) => String(x.id) === (values.parameterId || defaultParam));

  return (
    <>
      <PageHeader
        title="Registry"
        crumbs="Registry"
        description="Results that researchers have shared, with their method and provenance."
        actions={
          <>
            <span className="text-sm text-muted" aria-live="polite">
              {selected.size} selected
            </span>
            <Button disabled={selected.size === 0} onClick={() => setExporting(true)}>
              <Download aria-hidden /> Export selected
            </Button>
          </>
        }
      />

      <Panel>
        <form
          noValidate
          role="search"
          aria-label="Search and filters"
          className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 lg:grid-cols-3 xl:grid-cols-4 xl:items-start min-[110em]:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.1fr)_minmax(0,1.2fr)_auto]"
          onSubmit={(e) => e.preventDefault()}
        >
          <Field label="Search" error={errors.q?.message}>
            {({ id, describedBy, invalid }) => (
              <div className="relative">
                <Input
                  id={id}
                  type="search"
                  placeholder="Result ID or spectrum checksum"
                  className="pr-9"
                  aria-describedby={describedBy}
                  aria-invalid={invalid}
                  {...form.register('q')}
                />
                <Search
                  className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted"
                  aria-hidden
                />
              </div>
            )}
          </Field>
          <Field label="Target" error={errors.target?.message}>
            {({ id, describedBy, invalid }) => (
              <Input
                id={id}
                placeholder="Planet name"
                aria-describedby={describedBy}
                aria-invalid={invalid}
                {...form.register('target')}
              />
            )}
          </Field>
          <Field label="Model">
            {({ id }) => (
              <Select id={id} {...form.register('modelVersionId')}>
                <option value="">Any</option>
                {models.data?.map((m) => (
                  <option key={m.id} value={m.id}>
                    {modelLabel(m)}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Reliability">
            {({ id }) => (
              <Select id={id} {...form.register('reliability')}>
                <option value="any">Any</option>
                <option value="in">In distribution</option>
                <option value="unusual">Unusual input</option>
              </Select>
            )}
          </Field>
          <Field label="Parameter">
            {({ id }) => (
              <Select id={id} {...form.register('parameterId')}>
                {params.data?.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <fieldset className="flex min-w-0 flex-col gap-1.5">
            <legend className="mb-1.5 text-[0.8125rem] font-medium">
              {p ? `Range${p.unit ? `, ${p.unit}` : ''}` : 'Range'}
            </legend>
            <div className="grid grid-cols-2 gap-2">
              <Input
                inputMode="decimal"
                placeholder="from"
                aria-label={`${p?.name ?? 'Parameter'} from`}
                aria-invalid={!!errors.min}
                aria-describedby={errors.min || errors.max ? 'range-err' : undefined}
                {...form.register('min')}
              />
              <Input
                inputMode="decimal"
                placeholder="to"
                aria-label={`${p?.name ?? 'Parameter'} to`}
                aria-invalid={!!errors.max}
                aria-describedby={errors.min || errors.max ? 'range-err' : undefined}
                {...form.register('max')}
              />
            </div>
            {(errors.min || errors.max) && (
              <p id="range-err" className="text-[0.8125rem] font-medium text-danger">
                {errors.min?.message ?? errors.max?.message}
              </p>
            )}
          </fieldset>
          <div className="sm:col-span-2 lg:col-span-1 lg:mt-[1.6rem]">
            <Button type="button" variant="secondary" className="w-full xl:w-auto" onClick={clear}>
              Clear filters
            </Button>
          </div>
        </form>
      </Panel>

      <Panel>
        {search.isPending && <TableSkeleton label="Searching the registry" />}
        {search.isError && (
          <div className="p-4 sm:p-5">
            <Alert tone="danger" title="The registry could not be searched">
              <p>{search.error.message}</p>
              <Button className="mt-2.5" size="sm" variant="secondary" onClick={() => void search.refetch()}>
                <RotateCcw aria-hidden /> Retry
              </Button>
            </Alert>
          </div>
        )}
        {search.data && total === 0 && (
          <EmptyState
            icon={<SearchX />}
            title={isFiltered(filter) ? 'No shared results match these filters' : 'No shared results yet'}
            action={
              isFiltered(filter) && (
                <Button variant="secondary" onClick={clear}>
                  Clear filters
                </Button>
              )
            }
          >
            {/* The searched ID keeps its hyphens on one line (non-breaking hyphen). */}
            {filter.q
              ? describeEmpty(filter, params.data, models.data).replace(filter.q, filter.q.replace(/-/g, '\u2011'))
              : describeEmpty(filter, params.data, models.data)}
          </EmptyState>
        )}
        {items.length > 0 && (
          <div aria-busy={search.isFetching} className={cn(search.isFetching && 'opacity-70 transition-opacity')}>
            <div className="flex items-center gap-3 border-b border-border px-4 py-1 md:hidden">
              <Check
                checked={onPage === items.length}
                indeterminate={onPage > 0 && onPage < items.length}
                onChange={togglePage}
                label="Select all results on this page"
              />
              <span className="text-[0.8125rem] text-muted" aria-hidden>
                Select all on this page
              </span>
            </div>
            <ul className="flex flex-col md:hidden" aria-label="Shared results">
              {items.map((r) => {
                const v = r.parameters.find((x) => x.parameterId === shownParam);
                return (
                  <li
                    key={r.id}
                    className={cn(
                      'flex gap-3 border-b border-border px-4 py-3 last:border-b-0',
                      selected.has(r.id) && 'bg-surface2',
                    )}
                  >
                    <div className="pt-2.5">
                      <Check
                        checked={selected.has(r.id)}
                        onChange={() => toggle(r)}
                        label={`Select result ${resultLabel(r)}`}
                      />
                    </div>
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                      <span className="flex flex-wrap items-center justify-between gap-x-2">
                        {/* A public identifier is one long word: it may break anywhere, so it never widens a watch screen. */}
                        <Link
                          to={`/results/${r.id}`}
                          state={{ backTo }}
                          className="inline-flex min-h-touch min-w-0 items-center break-all font-mono"
                        >
                          {resultLabel(r)}
                        </Link>
                        <span className="text-[0.8125rem] text-muted">{r.sharedAt ? formatDay(r.sharedAt) : ''}</span>
                      </span>
                      <span className="flex flex-wrap gap-2">
                        <ReliabilityChip inDistribution={r.isInDistribution} />
                        <VisibilityChip visibility={r.visibility} />
                      </span>
                      {r.provenance.targetName && (
                        <span className="text-[0.8125rem] [overflow-wrap:anywhere]">{r.provenance.targetName}</span>
                      )}
                      <span className="text-[0.8125rem] text-muted">
                        <span className="font-mono">{modelName(r.modelVersionId)}</span>
                        {v && shownParam && (
                          <>
                            {' · '}
                            {parameterLabel(params.data, shownParam)}:{' '}
                            <span className="num font-mono text-text">{formatNumber(v.median)}</span>
                          </>
                        )}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
            <div className="hidden md:block">
              <Table>
                <caption className="sr-only">Shared results; tick results to export them</caption>
                <thead>
                  <tr>
                    <Th scope="col" className="w-12">
                      <Check
                        checked={onPage === items.length}
                        indeterminate={onPage > 0 && onPage < items.length}
                        onChange={togglePage}
                        label="Select all results on this page"
                      />
                    </Th>
                    <Th scope="col" aria-sort={ariaSort('result')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('result')}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        Result {sortIcon('result')}
                      </button>
                    </Th>
                    <Th scope="col" aria-sort={ariaSort('model')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('model')}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        Model {sortIcon('model')}
                      </button>
                    </Th>
                    <Th scope="col" aria-sort={ariaSort('reliability')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('reliability')}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        Reliability {sortIcon('reliability')}
                      </button>
                    </Th>
                    <Th scope="col" className="text-right" aria-sort={ariaSort('median')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('median')}
                        className="ml-auto inline-flex items-center gap-1 hover:text-text"
                      >
                        {shownParam ? parameterLabel(params.data, shownParam) : 'Parameter'} {sortIcon('median')}
                      </button>
                    </Th>
                    <Th scope="col" aria-sort={ariaSort('visibility')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('visibility')}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        Visibility {sortIcon('visibility')}
                      </button>
                    </Th>
                    <Th scope="col" aria-sort={ariaSort('sharedAt')}>
                      <button
                        type="button"
                        onClick={() => toggleSort('sharedAt')}
                        className="inline-flex items-center gap-1 hover:text-text"
                      >
                        Shared on {sortIcon('sharedAt')}
                      </button>
                    </Th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((r) => (
                    <RegistryRow
                      key={r.id}
                      result={r}
                      selected={selected.has(r.id)}
                      median={r.parameters.find((x) => x.parameterId === shownParam)?.median}
                      model={modelName(r.modelVersionId)}
                      backTo={backTo}
                      onToggle={toggle}
                    />
                  ))}
                </tbody>
              </Table>
            </div>
            <div className="flex flex-col gap-2 border-t border-border px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
              <span className="text-[0.8125rem] text-muted" aria-live="polite">
                {total} shared result{total === 1 ? '' : 's'} · showing {(page - 1) * PAGE + 1} to{' '}
                {(page - 1) * PAGE + items.length}
              </span>
              <Pagination page={page} pages={Math.ceil(total / PAGE)} onPage={setPage} label="Pages of the registry" />
            </div>
          </div>
        )}
      </Panel>

      <ExportDialog
        results={[...selected.values()]}
        open={exporting}
        onOpenChange={setExporting}
        onDone={() => setSelected(new Map())}
      />
    </>
  );
}
