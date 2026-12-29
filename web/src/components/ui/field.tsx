import { AlertTriangle, ChevronDown } from 'lucide-react';
import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

const control =
  'w-full min-h-touch rounded-control border border-control-border bg-bg px-3 text-sm text-text placeholder:text-muted ' +
  'disabled:opacity-45 aria-[invalid=true]:border-2 aria-[invalid=true]:border-danger';

interface FieldProps {
  label: string;
  error?: string;
  help?: ReactNode;
  children: (ids: { id: string; describedBy?: string; invalid: boolean }) => ReactNode;
}

/** Label, control, help and error text, connected for screen readers (aria-describedby, aria-invalid). */
export function Field({ label, error, help, children }: FieldProps) {
  const id = useId();
  const helpId = help ? `${id}-help` : undefined;
  const errId = error ? `${id}-err` : undefined;
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[0.8125rem] font-medium">
        {label}
      </label>
      {children({ id, describedBy: [errId, helpId].filter(Boolean).join(' ') || undefined, invalid: !!error })}
      {error && (
        <p id={errId} className="flex items-start gap-1.5 text-[0.8125rem] font-medium text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {help && (
        <p id={helpId} className="text-[0.8125rem] text-muted">
          {help}
        </p>
      )}
    </div>
  );
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(
  ({ className, ...props }, ref) => <input ref={ref} className={cn(control, className)} {...props} />,
);
Input.displayName = 'Input';

export const Select = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(
  ({ className, ...props }, ref) => (
    <div className="relative">
      <select ref={ref} className={cn(control, 'appearance-none pr-9', className)} {...props} />
      <ChevronDown
        className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
    </div>
  ),
);
Select.displayName = 'Select';
