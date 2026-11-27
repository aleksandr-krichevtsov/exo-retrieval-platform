import type { ReactNode } from 'react';
import { Logo } from './logo';
import { ThemeSwitch } from './theme-switch';

const STARS = Array.from({ length: 60 }, (_, i) => ({
  x: (i * 137) % 900,
  y: (i * 251) % 900,
  r: 1 + (i % 3) * 0.5,
  o: 0.25 + (i % 4) * 0.12,
}));

/** Decorative picture of the sign-in screen (UX spec, Figure 5): a star, its planet and a transit light curve. */
function Art() {
  return (
    <svg
      viewBox="0 0 900 900"
      width="100%"
      height="100%"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {STARS.map((s, i) => (
        <circle key={i} cx={s.x} cy={s.y} r={s.r} fill="rgb(var(--muted))" opacity={s.o} />
      ))}
      <circle cx="300" cy="470" r="150" fill="none" stroke="rgb(var(--border))" strokeWidth="1.5" />
      <circle
        cx="300"
        cy="470"
        r="250"
        fill="none"
        stroke="rgb(var(--border))"
        strokeWidth="1.5"
        strokeDasharray="3 9"
      />
      <circle cx="300" cy="470" r="64" fill="rgb(var(--primary))" opacity=".18" />
      <circle cx="300" cy="470" r="34" fill="rgb(var(--primary))" opacity=".75" />
      <circle cx="436" cy="408" r="15" fill="rgb(var(--info))" />
      <path
        d="M70 760 L330 760 L370 800 L560 800 L600 760 L840 760"
        fill="none"
        stroke="rgb(var(--info))"
        strokeWidth="2.5"
      />
      <text x="70" y="738" fontSize="15" fill="rgb(var(--muted))" fontFamily="IBM Plex Mono">
        transit depth
      </text>
    </svg>
  );
}

/** Pages for guests (sign in, create account, reset password): picture on the left from 64em, form on the right. */
export function AuthLayout({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[1fr_minmax(26rem,32rem)]">
      <div className="hidden border-r border-border bg-surface lg:block">
        <Art />
      </div>
      <div className="flex min-h-dvh flex-col">
        <header className="flex items-center justify-between gap-3 py-3 pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))] sm:pl-[max(2rem,env(safe-area-inset-left))] sm:pr-[max(2rem,env(safe-area-inset-right))]">
          <Logo />
          <ThemeSwitch compact />
        </header>
        <main
          id="main"
          className="flex flex-1 items-start justify-center px-4 pb-10 pt-4 sm:items-center sm:px-8 sm:pt-0"
        >
          <div className="flex w-full max-w-[26rem] flex-col gap-5">
            <div>
              <h1 tabIndex={-1} className="outline-none">
                {title}
              </h1>
              {subtitle && <p className="mt-1.5 text-muted">{subtitle}</p>}
            </div>
            {children}
          </div>
        </main>
      </div>
    </div>
  );
}
