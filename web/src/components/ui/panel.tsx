import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Outlined panel: the main container of content blocks (UX spec: outlines and two surface tones, no shadows). */
export function Panel({
  title,
  aside,
  children,
  className,
  ...props
}: HTMLAttributes<HTMLElement> & { title?: string; aside?: ReactNode }) {
  return (
    <section className={cn('min-w-0 rounded-panel border border-border bg-surface', className)} {...props}>
      {title && (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-5">
          <h2>{title}</h2>
          {aside && <div className="text-[0.8125rem] text-muted">{aside}</div>}
        </header>
      )}
      {children}
    </section>
  );
}
