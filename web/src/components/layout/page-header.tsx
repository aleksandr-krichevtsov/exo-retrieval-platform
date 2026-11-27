import { useEffect, type ReactNode } from 'react';

/**
 * Page header: breadcrumbs above the title (UX spec, Section 4), one h1 per page. Sets the document title
 * (WCAG 2.4.2); the app shell moves the focus to this h1 after a navigation.
 */
export function PageHeader({
  title,
  documentTitle,
  description,
  crumbs,
  actions,
  badge,
}: {
  title: string;
  /** Title of the browser tab, when it differs from the h1. */
  documentTitle?: string;
  description?: ReactNode;
  crumbs?: ReactNode;
  actions?: ReactNode;
  badge?: ReactNode;
}) {
  const tab = documentTitle ?? title;
  useEffect(() => {
    document.title = `${tab} · Exo Retrieval`;
  }, [tab]);
  return (
    <div className="flex flex-col gap-1">
      {crumbs && (
        <nav aria-label="Breadcrumb" className="text-[0.8125rem] text-muted">
          {crumbs}
        </nav>
      )}
      <div className="flex flex-col gap-3 md:flex-row md:items-end md:justify-between">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 tabIndex={-1} className="break-all outline-none sm:break-normal">
              {title}
            </h1>
            {badge}
          </div>
          {description && <p className="mt-1 text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2.5">{actions}</div>}
      </div>
    </div>
  );
}
