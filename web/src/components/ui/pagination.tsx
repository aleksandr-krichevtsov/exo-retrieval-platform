import { ChevronLeft, ChevronRight } from 'lucide-react';
import { pageList } from '@/lib/page-list';
import { cn } from '@/lib/utils';

/** Pagination (UX spec, component library). Each page number is a button of at least 44 px on touch screens. */
export function Pagination({
  page,
  pages,
  onPage,
  label = 'Pages',
}: {
  page: number;
  pages: number;
  onPage: (p: number) => void;
  label?: string;
}) {
  if (pages <= 1) return null;
  const btn =
    'grid min-h-9 min-w-9 place-items-center rounded-control px-2 text-sm pointer-coarse:min-h-touch pointer-coarse:min-w-touch';
  return (
    <nav aria-label={label}>
      <ul className="flex flex-wrap items-center gap-1">
        <li>
          <button
            type="button"
            className={cn(btn, 'text-muted hover:bg-surface2 disabled:opacity-45')}
            disabled={page <= 1}
            onClick={() => onPage(page - 1)}
            aria-label="Previous page"
          >
            <ChevronLeft className="size-4" aria-hidden />
          </button>
        </li>
        {pageList(page, pages).map((p, i) => (
          <li key={i}>
            {p === '…' ? (
              <span className={cn(btn, 'text-muted')} aria-hidden>
                …
              </span>
            ) : (
              <button
                type="button"
                className={cn(
                  btn,
                  'num font-mono hover:bg-surface2',
                  p === page && 'bg-surface2 font-semibold text-text shadow-[inset_0_-2px_0_rgb(var(--primary))]',
                )}
                aria-current={p === page ? 'page' : undefined}
                aria-label={`Page ${p}`}
                onClick={() => onPage(p)}
              >
                {p}
              </button>
            )}
          </li>
        ))}
        <li>
          <button
            type="button"
            className={cn(btn, 'text-muted hover:bg-surface2 disabled:opacity-45')}
            disabled={page >= pages}
            onClick={() => onPage(page + 1)}
            aria-label="Next page"
          >
            <ChevronRight className="size-4" aria-hidden />
          </button>
        </li>
      </ul>
    </nav>
  );
}
