import { useQuery } from '@tanstack/react-query';
import { LogOut, SlidersHorizontal } from 'lucide-react';
import { Suspense, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { identityApi } from '@/api/endpoints';
import { DeleteAccountDialog } from '@/features/account/delete-account-dialog';
import { ROLE_LABEL } from '@/features/auth/home';
import { SessionDialog } from '@/features/auth/session-dialog';
import { DisplaySettings } from '@/features/display/display-settings';
import { useRouteFocus } from '@/lib/use-route-focus';
import { cn } from '@/lib/utils';
import { useAuth } from '@/stores/auth';
import { Button } from '../ui/button';
import { PageSkeleton, Skeleton } from '../ui/skeleton';
import { ErrorBoundary } from './error-boundary';
import { Logo } from './logo';
import { navFor, type NavItem } from './nav';
import { ThemeSwitch } from './theme-switch';

function SideLink({ to, label, icon: Icon }: NavItem) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cn(
          'flex min-h-touch items-center gap-2.5 rounded-control px-2.5 font-medium text-muted no-underline hover:bg-surface2 hover:text-text',
          isActive && 'bg-surface2 text-text shadow-[inset_3px_0_0_rgb(var(--primary))]',
        )
      }
    >
      <Icon className="size-[1.125rem]" aria-hidden />
      {label}
    </NavLink>
  );
}

/**
 * Layout of the signed-in part (UX spec, Section 4): a persistent sidebar with the sections of the role, user block,
 * theme switch and Display settings from 64em; on narrower screens (phones, tablets in portrait) a top bar with the
 * user menu and a bottom tab bar within reach of the thumb, so the main navigation is always visible (Adaptive UI).
 * The tab bar hides while the on-screen keyboard is open, so it never covers the field being typed in.
 */
export function AppShell() {
  useRouteFocus();
  const [settings, setSettings] = useState<'display' | 'account' | 'delete' | null>(null);
  const roles = useAuth((s) => s.session?.roles ?? []);
  const signOut = useAuth((s) => s.signOut);
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const me = useQuery({ queryKey: ['me'], queryFn: identityApi.me, staleTime: 5 * 60_000 });
  const items = navFor(roles);
  const main = items.filter((i) => !i.admin);
  const admin = items.filter((i) => i.admin);
  const name = me.data?.fullName ?? '';
  const initials = name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
  const roleLabel = roles.map((r) => ROLE_LABEL[r]).join(', ');
  // Leave the protected page first; otherwise the route guard would remember it as the page to return to, and the
  // next user would be sent there after signing in.
  const leave = (notice?: string) => {
    setSettings(null);
    navigate('/sign-in', { replace: true });
    signOut(notice);
  };

  return (
    <div className="app-layout min-h-dvh lg:grid lg:grid-cols-[14.5rem_1fr]">
      <a href="#main" className="sr-only z-50 bg-surface p-3 focus:not-sr-only focus:fixed focus:left-2 focus:top-2">
        Skip to content
      </a>

      <aside className="app-sidebar sticky top-0 hidden h-dvh flex-col gap-1 border-r border-border bg-surface px-3 py-5 lg:flex">
        <div className="px-2.5 pb-4">
          <Logo />
        </div>
        <nav aria-label="Main navigation" className="flex flex-col gap-1">
          {main.map((i) => (
            <SideLink key={i.to} {...i} />
          ))}
          {admin.length > 0 && (
            <>
              <p className="px-2.5 pb-1.5 pt-4 text-xs font-medium text-muted">Administration</p>
              {admin.map((i) => (
                <SideLink key={i.to} {...i} />
              ))}
            </>
          )}
        </nav>
        <div className="mt-auto flex flex-col gap-3 border-t border-border pt-3">
          <ThemeSwitch />
          <Button variant="secondary" size="sm" onClick={() => setSettings('display')}>
            <SlidersHorizontal aria-hidden />
            Display settings
          </Button>
          <div className="flex items-center gap-1">
            {/* The user block opens the same dialog as the round button on phones: account and display. */}
            <button
              type="button"
              aria-haspopup="dialog"
              title="Account and display"
              className="flex min-h-touch min-w-0 flex-1 items-center gap-2.5 rounded-control px-1 text-left hover:bg-surface2"
              onClick={() => setSettings('account')}
            >
              <span
                className="grid size-8 shrink-0 place-items-center rounded-full border border-control-border bg-surface2 text-xs font-semibold"
                aria-hidden
              >
                {initials}
              </span>
              <span className="min-w-0 flex-1">
                {me.isPending ? (
                  <Skeleton className="mb-1 h-3 w-24" />
                ) : (
                  <span className="block truncate text-sm font-medium">{name}</span>
                )}
                <span className="block truncate text-xs text-muted">{roleLabel}</span>
              </span>
            </button>
            <Button
              variant="ghost"
              size="icon"
              aria-label={name ? `Sign out ${name}` : 'Sign out'}
              title="Sign out"
              onClick={() => leave()}
            >
              <LogOut aria-hidden />
            </Button>
          </div>
        </div>
      </aside>

      <header className="app-topbar sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-border bg-surface pb-2 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.5rem,env(safe-area-inset-top))] lg:hidden">
        <Logo />
        <div className="flex items-center gap-2">
          <div className="max-[21.99em]:hidden">
            <ThemeSwitch compact />
          </div>
          {/* User menu on phones and tablets: name, role, Sign out and Display settings. */}
          <Button
            variant="secondary"
            size="icon"
            className="rounded-full font-semibold text-text"
            // The name starts with the visible initials (WCAG 2.5.3, label in name).
            aria-label={name ? `${initials}: account and display for ${name}` : 'Account and display'}
            aria-haspopup="dialog"
            onClick={() => setSettings('account')}
          >
            {initials || <SlidersHorizontal aria-hidden />}
          </Button>
        </div>
      </header>

      <main
        id="main"
        className="app-main safe-px mx-auto flex w-full max-w-[90rem] min-w-0 min-[160em]:max-w-[130rem] flex-col gap-5 pb-28 pt-5 lg:px-9 lg:pb-9 lg:pt-7"
      >
        <ErrorBoundary page resetKey={pathname}>
          <Suspense fallback={<PageSkeleton />}>
            <Outlet />
          </Suspense>
        </ErrorBoundary>
      </main>

      <nav
        aria-label="Main navigation"
        className="app-tabbar fixed inset-x-0 bottom-0 z-30 grid overflow-x-auto border-t [[data-keyboard=open]_&]:hidden border-border bg-surface pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] lg:hidden"
        style={{
          // The number of sections depends on the role. Each column is at least 44 px; on a watch with five sections
          // the bar scrolls sideways instead of making the targets smaller.
          gridTemplateColumns: `repeat(${items.length}, minmax(2.75rem, 1fr))`,
        }}
      >
        {items.map(({ to, label, icon: Icon }) => (
          <NavLink
            key={to}
            to={to}
            title={label}
            className={({ isActive }) =>
              cn(
                'flex min-h-14 flex-col items-center justify-center gap-0.5 px-1 text-center text-[0.75rem] font-medium leading-tight text-muted no-underline',
                isActive && 'text-primary shadow-[inset_0_3px_0_rgb(var(--primary))]',
              )
            }
          >
            <Icon className="size-5" aria-hidden />
            {/* Very narrow screens (a watch): icons only; the name stays for screen readers and as the tooltip. */}
            <span className="max-[21.99em]:sr-only">{label}</span>
          </NavLink>
        ))}
      </nav>
      <DisplaySettings
        open={settings === 'display' || settings === 'account'}
        onOpenChange={(o) => !o && setSettings(null)}
        account={
          settings === 'account'
            ? { name, role: roleLabel, onSignOut: () => leave(), onDelete: () => setSettings('delete') }
            : undefined
        }
      />
      <DeleteAccountDialog
        open={settings === 'delete'}
        onOpenChange={(o) => !o && setSettings(null)}
        onDeleted={leave}
      />
      <SessionDialog />
    </div>
  );
}
