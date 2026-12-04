import { cn } from '@/lib/utils';

/** A grey bar. Never wider than its container: on a watch a fixed width (w-72 = 18rem) would widen the page while
 *  it loads. */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('h-3 max-w-full animate-pulse rounded-full bg-surface2', className)} aria-hidden />;
}

/** Loading placeholder in the shape of a table, so the layout does not jump when data arrive (UX spec, page states). */
export function TableSkeleton({ rows = 5, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4 p-5">
      <span className="sr-only">{label}…</span>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex gap-4">
          <Skeleton className="w-1/4" />
          <Skeleton className="w-1/5" />
          <Skeleton className="w-1/3" />
        </div>
      ))}
    </div>
  );
}

/** Placeholder of a whole page while its code or its data load. */
export function PageSkeleton({ label = 'Loading the page' }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-5">
      <span className="sr-only">{label}…</span>
      <Skeleton className="h-3 w-32" />
      <Skeleton className="h-8 w-72" />
      <div className="rounded-panel border border-border bg-surface">
        <TableSkeleton rows={4} label={label} />
      </div>
    </div>
  );
}
