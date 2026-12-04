import { cva, type VariantProps } from 'class-variance-authority';
import type { ReactNode } from 'react';

// On a watch (below 22em) a long chip may wrap to two lines instead of running into the edge of a narrow card.
const chip = cva(
  'inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[0.78rem] font-medium max-[21.99em]:h-auto max-[21.99em]:min-h-6 max-[21.99em]:max-w-full max-[21.99em]:whitespace-normal max-[21.99em]:py-0.5',
  {
    variants: {
      tone: {
        success: 'bg-success-bg text-success',
        warning: 'bg-warning-bg text-warning',
        danger: 'bg-danger-bg text-danger',
        info: 'bg-info-bg text-info',
        neutral: 'bg-surface2 text-muted',
      },
    },
    defaultVariants: { tone: 'neutral' },
  },
);

/** Status chip: always a word, the colour only repeats it (WCAG 1.4.1). */
export function Chip({ tone, dot, children }: VariantProps<typeof chip> & { dot?: boolean; children: ReactNode }) {
  return (
    <span className={chip({ tone })}>
      {dot && <span className="size-[7px] rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

export function ReliabilityChip({ inDistribution }: { inDistribution: boolean }) {
  return inDistribution ? (
    <Chip tone="success" dot>
      In distribution
    </Chip>
  ) : (
    <Chip tone="warning" dot>
      Unusual input
    </Chip>
  );
}

export function VisibilityChip({ visibility }: { visibility: 'private' | 'shared' | 'public' }) {
  const label = { private: 'Private', shared: 'Shared', public: 'Public' }[visibility];
  return <Chip tone={visibility === 'public' ? 'info' : 'neutral'}>{label}</Chip>;
}

/** Status of a job or a batch (UX spec, component library: Failed, Running, Queued). */
export function JobStatusChip({ status }: { status: 'queued' | 'running' | 'succeeded' | 'failed' }) {
  if (status === 'failed')
    return (
      <Chip tone="danger" dot>
        Failed
      </Chip>
    );
  if (status === 'running')
    return (
      <Chip tone="info" dot>
        Running
      </Chip>
    );
  if (status === 'queued') return <Chip>Queued</Chip>;
  return (
    <Chip tone="success" dot>
      Done
    </Chip>
  );
}
