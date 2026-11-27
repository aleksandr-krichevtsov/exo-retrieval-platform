import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';

export type StepState = 'done' | 'current' | 'failed' | 'upcoming';

/** Steps of a retrieval: Upload → Validate → Retrieve → Result. The state is also written as text for screen readers. */
export function Stepper({ steps }: { steps: { label: string; state: StepState }[] }) {
  return (
    <ol className="flex flex-wrap items-center gap-x-2.5 gap-y-2" aria-label="Progress">
      {steps.map((s, i) => (
        <li key={s.label} className="flex items-center gap-2.5">
          {i > 0 && <span className="hidden h-px w-8 bg-control-border sm:block" aria-hidden />}
          <span
            className={cn(
              'flex items-center gap-2 text-[0.8125rem] font-medium text-muted',
              s.state === 'current' && 'text-text',
              s.state === 'failed' && 'text-danger',
            )}
            aria-current={s.state === 'current' ? 'step' : undefined}
          >
            <span
              className={cn(
                'grid size-6 place-items-center rounded-full border border-control-border font-mono text-xs',
                s.state === 'done' && 'border-success bg-success-bg text-success',
                s.state === 'current' && 'border-2 border-primary text-primary',
                s.state === 'failed' && 'border-2 border-danger text-danger',
              )}
              aria-hidden
            >
              {s.state === 'done' ? <Check className="size-3.5" /> : s.state === 'failed' ? '!' : i + 1}
            </span>
            {s.label}
            <span className="sr-only"> ({s.state})</span>
          </span>
        </li>
      ))}
    </ol>
  );
}
