import { Moon, Sun } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useTheme, type Theme } from '@/stores/theme';

const OPTIONS: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'dark', label: 'Space', icon: Moon },
  { value: 'light', label: 'Science', icon: Sun },
];

/** Theme switch (UX spec: Space, Science): two toggle buttons; each is reachable with Tab and says whether it is on. */
export function ThemeSwitch({ compact }: { compact?: boolean }) {
  const { theme, setTheme } = useTheme();
  return (
    <div
      role="group"
      aria-label="Theme"
      className="grid grid-cols-2 overflow-hidden rounded-control border border-control-border"
    >
      {OPTIONS.map(({ value, label, icon: Icon }) => (
        <button
          key={value}
          type="button"
          aria-pressed={theme === value}
          onClick={() => setTheme(value)}
          className={cn(
            'flex min-h-touch min-w-touch items-center justify-center gap-1.5 px-3 text-[0.8125rem] text-muted',
            theme === value && 'bg-surface2 font-semibold text-text',
          )}
        >
          <Icon className="size-4" aria-hidden />
          <span className={compact ? 'sr-only' : undefined}>{label}</span>
        </button>
      ))}
    </div>
  );
}
