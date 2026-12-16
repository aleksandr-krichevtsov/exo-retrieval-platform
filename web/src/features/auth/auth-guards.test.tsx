import { act, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configureClient } from '@/api/client';
import { useAuth } from '@/stores/auth';
import { jsonResponse, renderWithProviders } from '@/test/render';
import { homeOf, ROLE_LABEL } from './home';
import { RequireAuth } from './require-auth';
import { registerSchema, resetConfirmSchema, resetRequestSchema, signInSchema } from './schemas';
import { SessionDialog } from './session-dialog';
import { useSessionTimer } from './session-timer';

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
const makeJwt = (sub: string, roles: string[], expOffsetSec = 3600) =>
  `${b64({ alg: 'HS256' })}.${b64({ sub, roles, exp: Math.floor(Date.now() / 1000) + expOffsetSec })}.sig`;

describe('Auth schemas and role home helpers', () => {
  it('validates email edge cases and password strength rules across all auth schemas', () => {
    expect(signInSchema.safeParse({ email: 'no-at-sign', password: 'x' }).success).toBe(false);
    expect(signInSchema.safeParse({ email: 'user@', password: 'x' }).success).toBe(false);
    expect(signInSchema.safeParse({ email: 'user@nodot', password: 'x' }).success).toBe(false);
    expect(signInSchema.safeParse({ email: 'tom@example.org', password: 'secret' }).success).toBe(true);

    expect(
      registerSchema.safeParse({
        fullName: 'Tom',
        email: 'tom@example.org',
        password: 'short1',
        confirm: 'short1',
      }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        fullName: 'Tom',
        email: 'tom@example.org',
        password: 'Password123',
        confirm: 'Different123',
      }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        fullName: 'Tom',
        email: 'tom@example.org',
        password: 'Password123',
        confirm: 'Password123',
      }).success,
    ).toBe(true);

    expect(resetRequestSchema.safeParse({ email: 'tom@example.org' }).success).toBe(true);
    expect(resetConfirmSchema.safeParse({ password: 'Password123', confirm: 'Password123' }).success).toBe(true);
    expect(resetConfirmSchema.safeParse({ password: 'Password123', confirm: 'Other12345' }).success).toBe(false);
  });

  it('routes researchers to /results and curators/admins to /registry', () => {
    expect(homeOf(['researcher'])).toBe('/results');
    expect(homeOf(['curator'])).toBe('/registry');
    expect(homeOf(['admin'])).toBe('/registry');
    expect(ROLE_LABEL.admin).toBe('Administrator');
  });
});

describe('RequireAuth, useSessionTimer and SessionDialog', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    configureClient(
      () => useAuth.getState().session?.token ?? null,
      () => useAuth.getState().expire(),
    );
    useAuth.setState({ session: null, expired: false, notice: null, signedOut: false });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    sessionStorage.clear();
    vi.useRealTimers();
  });

  it('redirects guests to /sign-in, blocks wrong roles with guidance, and allows authorised roles', () => {
    const app = (
      <Routes>
        <Route path="/sign-in" element={<p>Sign-in target</p>} />
        <Route element={<RequireAuth roles={['curator', 'admin']} />}>
          <Route path="/registry" element={<p>Curator registry</p>} />
        </Route>
      </Routes>
    );

    // Guest -> redirect to /sign-in
    const { unmount } = renderWithProviders(app, { route: '/registry' });
    expect(screen.getByText('Sign-in target')).toBeInTheDocument();
    unmount();

    // Researcher opening curator-only route -> role guidance page
    useAuth.getState().signIn(makeJwt('u1', ['researcher']));
    const r2 = renderWithProviders(app, { route: '/registry' });
    expect(screen.getByText('Not available for your role')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to your start page' })).toHaveAttribute('href', '/results');
    r2.unmount();

    // Curator -> permitted
    useAuth.getState().signIn(makeJwt('u2', ['curator']));
    renderWithProviders(app, { route: '/registry' });
    expect(screen.getByText('Curator registry')).toBeInTheDocument();
  });

  it('marks session expired when the JWT timer elapses', () => {
    vi.useFakeTimers();
    useAuth.getState().signIn(makeJwt('u1', ['researcher'], 10));
    const { unmount } = renderHook(() => useSessionTimer());
    expect(useAuth.getState().expired).toBe(false);
    act(() => {
      vi.advanceTimersByTime(11_000);
    });
    expect(useAuth.getState().expired).toBe(true);
    unmount();
  });

  it('re-authenticates in SessionDialog (same user stays, different user navigates) and supports Sign out', async () => {
    useAuth.getState().signIn(makeJwt('u1', ['researcher']));
    useAuth.getState().expire();

    const curatorJwt = makeJwt('u2', ['curator']);
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: curatorJwt, expiresIn: 3600 }));

    renderWithProviders(
      <Routes>
        <Route
          path="/retrieve"
          element={
            <>
              <p>Work in progress</p>
              <SessionDialog />
            </>
          }
        />
        <Route path="/registry" element={<p>Curator home</p>} />
        <Route path="/sign-in" element={<p>Signed out page</p>} />
      </Routes>,
      { route: '/retrieve' },
    );

    expect(screen.getByText('Your session has expired')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('E-mail'), 'anna.weber@example.org');
    await userEvent.type(screen.getByLabelText('Password'), 'Test-password-1');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Curator home')).toBeInTheDocument();

    // Sign out path from expired dialog
    useAuth.getState().expire();
    const r2 = renderWithProviders(
      <Routes>
        <Route path="/retrieve" element={<SessionDialog />} />
        <Route path="/sign-in" element={<p>Signed out page</p>} />
      </Routes>,
      { route: '/retrieve' },
    );
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await waitFor(() => expect(useAuth.getState().session).toBeNull());
    expect(screen.getByText('Signed out page')).toBeInTheDocument();
    r2.unmount();
  });
});
