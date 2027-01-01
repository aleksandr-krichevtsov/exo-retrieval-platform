import { LogOut, Monitor, Moon, Sun, Trash2, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { useDevice } from '@/lib/use-device';
import { cn } from '@/lib/utils';
import { TEXT_SCALE, useTheme, type Scheme, type TextSize } from '@/stores/theme';

const SCHEMES: { value: Scheme; label: string; icon: LucideIcon }[] = [
  { value: 'dark', label: 'Space (dark)', icon: Moon },
  { value: 'light', label: 'Science (light)', icon: Sun },
  { value: 'system', label: 'Same as device', icon: Monitor },
];
const SIZES: { value: TextSize; label: string }[] = [
  { value: 'standard', label: 'Standard' },
  { value: 'large', label: 'Large' },
  { value: 'larger', label: 'Larger' },
];
const DEVICE_LABEL = {
  watch: 'Watch or very narrow screen',
  phone: 'Phone',
  tablet: 'Tablet',
  desktop: 'Desktop',
  large: 'Large screen',
};

function Choice({
  name,
  checked,
  onChange,
  children,
}: {
  name: string;
  checked: boolean;
  onChange: () => void;
  children: ReactNode;
}) {
  return (
    <label
      className={cn(
        'relative flex min-h-touch cursor-pointer items-center gap-2.5 rounded-control border border-control-border px-3 text-sm',
        'has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[rgb(var(--focus))]',
        checked && 'border-primary bg-surface2 font-semibold',
      )}
    >
      {/* The native radio covers the whole choice, invisible: one tap target, arrow keys move between choices. */}
      <input
        type="radio"
        name={name}
        checked={checked}
        onChange={onChange}
        className="absolute inset-0 m-0 size-full cursor-pointer appearance-none opacity-0"
      />
      {children}
    </label>
  );
}

/**
 * Display settings (Adaptive UI: the user chooses the colour scheme and the scale of the interface). Saved in this
 * browser and applied before the first paint on the next visit. Opened from the user block, the same dialog is the user
 * menu: name, role, Sign out and Delete account.
 */
export function DisplaySettings({
  open,
  onOpenChange,
  account,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Shown when the dialog is opened from the user block (sidebar) or the round button (phones and tablets). */
  account?: { name: string; role: string; onSignOut: () => void; onDelete: () => void };
}) {
  const { scheme, setScheme, textSize, setTextSize } = useTheme();
  const d = useDevice();
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={account ? 'Account and display' : 'Display settings'}
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Done
        </Button>
      }
    >
      {account && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3.5">
          <div className="min-w-0">
            <p className="font-medium">{account.name}</p>
            <p className="text-sm text-muted">{account.role}</p>
          </div>
          <Button variant="secondary" aria-label={`Sign out ${account.name}`.trim()} onClick={account.onSignOut}>
            <LogOut aria-hidden />
            Sign out
          </Button>
        </div>
      )}
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-2 text-sm font-semibold">Theme</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {SCHEMES.map(({ value, label, icon: Icon }) => (
            <Choice key={value} name="scheme" checked={scheme === value} onChange={() => setScheme(value)}>
              <Icon className="size-4 shrink-0" aria-hidden />
              {label}
            </Choice>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className="pb-2 text-sm font-semibold">Text size</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {SIZES.map(({ value, label }) => (
            <Choice key={value} name="text-size" checked={textSize === value} onChange={() => setTextSize(value)}>
              <span style={{ fontSize: `${TEXT_SCALE[value]}em` }} aria-hidden>
                Aa
              </span>
              {label} ({Math.round(TEXT_SCALE[value] * 1000) / 10} %)
            </Choice>
          ))}
        </div>
        <p className="text-xs text-muted">
          Applies on top of the text size of your browser; browser zoom also works.
          {d.device === 'watch' && ' A screen this narrow keeps the standard size, so that everything still fits.'}
        </p>
      </fieldset>
      <div className="rounded-control bg-surface2 px-3 py-2.5 text-sm">
        <p className="font-semibold">This screen</p>
        <p className="text-muted">
          {DEVICE_LABEL[d.device]}, {d.orientation}, {d.pointer === 'coarse' ? 'touch' : 'mouse or touchpad'}, pixel
          density {d.dpr}×,{' '}
          <span className="num">
            {d.width} × {d.height}
          </span>{' '}
          px
          {d.folded ? ', foldable screen with two segments' : ''}. The layout adapts to it automatically.
        </p>
      </div>
      {account && (
        <Button variant="danger" size="sm" className="self-start" onClick={account.onDelete}>
          <Trash2 aria-hidden />
          Delete account…
        </Button>
      )}
    </Dialog>
  );
}
