import * as T from '@radix-ui/react-tabs';
import type { ReactNode } from 'react';

/** Tabs (UX spec, component library: Parameters / Spectrum / Provenance). Arrow keys move between tabs (Radix). */
export function Tabs({
  items,
  label,
}: {
  items: { value: string; label: string; content: ReactNode }[];
  label: string;
}) {
  return (
    <T.Root defaultValue={items[0]?.value} className="flex flex-col gap-4">
      <T.List aria-label={label} className="flex gap-1 overflow-x-auto border-b border-border">
        {items.map((i) => (
          <T.Trigger
            key={i.value}
            value={i.value}
            className="min-h-touch whitespace-nowrap px-3 text-sm font-medium text-muted data-[state=active]:text-text data-[state=active]:shadow-[inset_0_-2px_0_rgb(var(--primary))]"
          >
            {i.label}
          </T.Trigger>
        ))}
      </T.List>
      {items.map((i) => (
        <T.Content key={i.value} value={i.value} className="flex flex-col gap-5 outline-none">
          {i.content}
        </T.Content>
      ))}
    </T.Root>
  );
}
