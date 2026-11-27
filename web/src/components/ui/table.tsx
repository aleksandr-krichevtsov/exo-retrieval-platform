import type { HTMLAttributes, TdHTMLAttributes, ThHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

/**
 * Table that scrolls horizontally inside its panel on narrow screens instead of overflowing the page. The scroll area
 * can take the keyboard focus, so it can be scrolled with the arrow keys (WCAG 2.1.1; axe "scrollable-region-focusable").
 */
export function Table({ className, ...props }: HTMLAttributes<HTMLTableElement>) {
  return (
    <div
      className="overflow-x-auto rounded-[inherit] focus-visible:outline-offset-[-2px]"
      tabIndex={0}
      role="region"
      aria-label="Table, scrolls sideways on narrow screens"
    >
      <table className={cn('w-full border-collapse text-sm', className)} {...props} />
    </div>
  );
}

export function Th({ className, ...props }: ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        'whitespace-nowrap border-b border-border bg-surface2 px-3.5 py-2.5 text-left text-[0.78rem] font-medium text-muted',
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn('border-b border-border px-3.5 py-2.5 align-middle', className)} {...props} />;
}
