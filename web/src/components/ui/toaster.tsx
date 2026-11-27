import { CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useToasts, type Toast } from '@/stores/toast';
import { Button } from './button';

const icon = { success: CheckCircle2, error: XCircle, info: Info };
const colour = { success: 'text-success', error: 'text-danger', info: 'text-info' };

function Item({ t, dismiss }: { t: Toast; dismiss: (id: number) => void }) {
  const Icon = icon[t.kind];
  return (
    <div className="pointer-events-auto flex w-full max-w-sm animate-enter items-start gap-2.5 rounded-panel border border-control-border bg-surface2 p-3 text-sm">
      <Icon className={`mt-0.5 size-4 shrink-0 ${colour[t.kind]}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{t.title}</p>
        {t.detail && <p className="break-words text-muted">{t.detail}</p>}
      </div>
      <Button
        variant="ghost"
        size="icon"
        className="-my-2 -mr-2"
        aria-label={`Close message: ${t.title}`}
        onClick={() => dismiss(t.id)}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

/**
 * Toast stack. Two live regions that exist from the start: errors are announced at once (assertive), confirmations
 * politely. Each message is announced once, because the region itself carries the role and the items do not.
 */
export function Toaster() {
  const { toasts, dismiss } = useToasts();
  const list = 'flex w-full flex-col items-center gap-2 lg:items-end';
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-20 z-50 flex flex-col gap-2 lg:bottom-5 lg:left-auto lg:right-5 lg:w-96">
      <div role="alert" aria-live="assertive" className={list}>
        {toasts
          .filter((t) => t.kind === 'error')
          .map((t) => (
            <Item key={t.id} t={t} dismiss={dismiss} />
          ))}
      </div>
      <div role="status" aria-live="polite" className={list}>
        {toasts
          .filter((t) => t.kind !== 'error')
          .map((t) => (
            <Item key={t.id} t={t} dismiss={dismiss} />
          ))}
      </div>
    </div>
  );
}
