import * as T from '@radix-ui/react-tooltip';
import type { ReactNode } from 'react';

/**
 * Tooltip (UX spec, component library): a short explanation on hover and on keyboard focus. Never the only place
 * of information needed to finish a task; the trigger must be focusable. Each tooltip carries its own provider.
 */
export function Tooltip({ content, children }: { content: string; children: ReactNode }) {
  return (
    <T.Provider delayDuration={300}>
      <T.Root>
        <T.Trigger asChild>{children}</T.Trigger>
        <T.Portal>
          <T.Content
            sideOffset={6}
            className="z-50 max-w-xs rounded-control border border-control-border bg-surface2 px-2.5 py-1.5 text-[0.8125rem] text-text"
          >
            {content}
            <T.Arrow className="fill-[rgb(var(--surface2))]" />
          </T.Content>
        </T.Portal>
      </T.Root>
    </T.Provider>
  );
}
