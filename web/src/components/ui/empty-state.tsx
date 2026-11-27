import type { ReactNode } from 'react';

/** Empty state: why the list is empty and what to do next (UX spec, section 4). */
export function EmptyState({
  icon,
  title,
  children,
  action,
  level = 2,
}: {
  icon: ReactNode;
  title: string;
  /** Heading level: 2 inside a page, 1 when the empty state is the whole page (one h1 per page). */
  level?: 1 | 2;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center gap-2.5 px-5 py-11 text-center">
      <div className="text-muted [&_svg]:size-8">{icon}</div>
      {level === 1 ? <h1 className="text-2xl">{title}</h1> : <h2>{title}</h2>}
      {children && <p className="max-w-md text-muted">{children}</p>}
      {action && <div className="mt-1.5">{action}</div>}
    </div>
  );
}
