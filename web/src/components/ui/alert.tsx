import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const tones = {
  success: ['border-success bg-success-bg text-success', CheckCircle2],
  info: ['border-info bg-info-bg text-info', Info],
  warning: ['border-warning bg-warning-bg text-warning', AlertTriangle],
  danger: ['border-danger bg-danger-bg text-danger', XCircle],
} as const;

/**
 * Message block: icon + title + text (UX spec: never colour alone). `live` marks a message that appears after an
 * action: errors and warnings are then announced at once (role alert), others politely (role status). A message
 * that is part of the page when it loads is read in the normal reading order and needs no role (WCAG 4.1.3).
 */
export function Alert({
  tone,
  title,
  children,
  className,
  live,
}: {
  tone: keyof typeof tones;
  title: string;
  children?: ReactNode;
  className?: string;
  live?: boolean;
}) {
  const [cls, Icon] = tones[tone];
  return (
    <div
      role={live ? (tone === 'danger' || tone === 'warning' ? 'alert' : 'status') : undefined}
      className={cn('flex gap-2.5 rounded-panel border p-3 text-sm', cls, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div>
        <p className="font-semibold">{title}</p>
        {children && <div className="text-text">{children}</div>}
      </div>
    </div>
  );
}
