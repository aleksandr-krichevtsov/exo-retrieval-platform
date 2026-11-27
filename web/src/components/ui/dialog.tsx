import * as D from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { Button } from './button';

/**
 * Modal dialog (Radix): focus stays inside, Esc closes, focus returns to the opener (UX spec, component library).
 * Phone: a sheet from the bottom edge; from 40em: centred. `dismissible={false}` keeps it open until the user acts.
 */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
  dismissible = true,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  children?: ReactNode;
  footer?: ReactNode;
  dismissible?: boolean;
}) {
  // The dialogs are opened from the page state, not from a Radix trigger, so the element that had the focus is
  // remembered here and gets it back when the dialog closes (WCAG 2.4.3; UX spec, Section 10).
  const opener = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (open) opener.current = document.activeElement as HTMLElement | null;
  }, [open]);
  const block = (e: Event) => {
    if (!dismissible) e.preventDefault();
  };
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-40 animate-fade bg-[rgb(5_8_20/0.62)]" />
        <D.Content
          {...(description ? {} : { 'aria-describedby': undefined })}
          onEscapeKeyDown={block}
          onCloseAutoFocus={(e) => {
            if (opener.current?.isConnected) {
              e.preventDefault();
              opener.current.focus();
            }
          }}
          onPointerDownOutside={block}
          onInteractOutside={block}
          className="fixed inset-x-0 bottom-0 z-50 max-h-[92dvh] animate-enter sm:animate-fade overflow-y-auto rounded-t-dialog border border-control-border bg-surface
                     sm:inset-auto sm:left-1/2 sm:top-1/2 sm:w-[min(40rem,calc(100vw-2rem))] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-dialog"
        >
          <div className="flex items-start justify-between gap-4 px-5 pb-1 pt-4">
            <D.Title asChild>
              <h2>{title}</h2>
            </D.Title>
            {dismissible && (
              <D.Close asChild>
                <Button variant="ghost" size="icon" aria-label="Close">
                  <X aria-hidden />
                </Button>
              </D.Close>
            )}
          </div>
          {description && <D.Description className="px-5 text-sm text-muted">{description}</D.Description>}
          <div className="flex flex-col gap-3.5 px-5 py-3">{children}</div>
          {footer && (
            <div className="flex flex-col-reverse gap-2.5 border-t border-border px-5 py-3.5 sm:flex-row sm:justify-end">
              {footer}
            </div>
          )}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
