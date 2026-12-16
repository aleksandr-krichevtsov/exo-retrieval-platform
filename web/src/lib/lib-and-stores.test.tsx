import { act, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, useNavigate } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import { decodeToken, useAuth } from '@/stores/auth';
import { useTheme } from '@/stores/theme';
import { toast, useToasts } from '@/stores/toast';
import { modelLabel, resultLabel, trainingDataLabel } from './labels';
import { logger } from './logger';
import { createQueryClient, shouldRetry } from './query-client';
import { useDevice, useDeviceAttributes, useKeyboardAware } from './use-device';
import { useMediaQuery } from './use-media-query';
import { POLL_WINDOW_MS, usePollWindow } from './use-poll-window';
import { useRouteFocus } from './use-route-focus';
import { formatDate, formatDay } from './utils';

const b64 = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
const makeJwt = (sub: string, roles: string[]) =>
  `${b64({ alg: 'HS256' })}.${b64({ sub, roles, exp: Math.floor(Date.now() / 1000) + 3600 })}.sig`;

describe('QueryClient retry & toast error handling', () => {
  beforeEach(() => {
    useToasts.setState({ toasts: [] });
  });

  it('retries transient errors (0, 429, 5xx) up to twice and never retries 4xx', () => {
    expect(shouldRetry(0, new ApiError(0, 'offline'))).toBe(true);
    expect(shouldRetry(1, new ApiError(429, 'rate limit'))).toBe(true);
    expect(shouldRetry(1, new ApiError(503, 'down'))).toBe(true);
    expect(shouldRetry(2, new ApiError(503, 'down'))).toBe(false);
    expect(shouldRetry(0, new ApiError(400, 'bad'))).toBe(false);
    expect(shouldRetry(0, new ApiError(401, 'unauth'))).toBe(false);
    expect(shouldRetry(0, new ApiError(403, 'forbidden'))).toBe(false);
    expect(shouldRetry(0, new ApiError(422, 'invalid'))).toBe(false);
  });

  it('emits toasts for background query refresh errors and non-silent mutations, skipping 401 and silent', () => {
    const qc = createQueryClient();
    const qCache = qc.getQueryCache();
    const mCache = qc.getMutationCache();

    // Simulate background refetch error when cached data already exists
    qCache.config.onError?.(new Error('Network blip'), {
      meta: undefined,
      state: { data: { id: 1 } },
    } as never);
    expect(useToasts.getState().toasts.some((t) => t.title === 'Could not refresh the data')).toBe(true);

    // Silent query error produces no additional toast
    const before = useToasts.getState().toasts.length;
    qCache.config.onError?.(new Error('Silent'), { meta: { silent: true }, state: { data: { id: 1 } } } as never);
    expect(useToasts.getState().toasts).toHaveLength(before);

    // Mutation error emits toast unless silent or 401
    mCache.config.onError?.(new ApiError(500, 'Server err'), undefined, undefined, { meta: undefined } as never);
    expect(useToasts.getState().toasts.some((t) => t.title === 'The action failed')).toBe(true);

    const before401 = useToasts.getState().toasts.length;
    mCache.config.onError?.(new ApiError(401, 'Expired'), undefined, undefined, { meta: undefined } as never);
    expect(useToasts.getState().toasts).toHaveLength(before401);
  });
});

describe('Device, media-query, poll-window and route-focus hooks', () => {
  const origMatchMedia = window.matchMedia;
  const origVisualViewport = window.visualViewport;

  afterEach(() => {
    window.matchMedia = origMatchMedia;
    Object.defineProperty(window, 'visualViewport', { value: origVisualViewport, configurable: true });
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('classifies device screen classes, writes html data attributes, and reacts to keyboard visualViewport shrink', () => {
    const mockMatches = (active: string[]) => {
      window.matchMedia = (q: string) =>
        ({
          matches: active.includes(q),
          media: q,
          onchange: null,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
        }) as MediaQueryList;
    };

    mockMatches(['(max-width: 21.99em)', '(pointer: coarse)']);
    const { result, rerender, unmount } = renderHook(() => {
      useDeviceAttributes();
      return useDevice();
    });
    expect(result.current.device).toBe('watch');
    expect(result.current.pointer).toBe('coarse');
    expect(document.documentElement.dataset.device).toBe('watch');

    mockMatches(['(min-width: 160em)']);
    act(() => window.dispatchEvent(new Event('resize')));
    rerender();
    expect(result.current.device).toBe('large');
    unmount();

    // Keyboard-aware visualViewport fallback on coarse pointer
    mockMatches(['(pointer: coarse)']);
    const listeners: (() => void)[] = [];
    Object.defineProperty(window, 'visualViewport', {
      configurable: true,
      value: {
        scale: 1,
        height: window.innerHeight - 250,
        addEventListener: (_e: string, fn: () => void) => listeners.push(fn),
        removeEventListener: () => {},
      },
    });
    const kb = renderHook(() => useKeyboardAware());
    act(() => listeners.forEach((fn) => fn()));
    expect(document.documentElement.dataset.keyboard).toBe('open');
    kb.unmount();
  });

  it('tracks media query changes, stops polling after POLL_WINDOW_MS, and focuses main h1 on route change', () => {
    vi.useFakeTimers();
    const listeners: (() => void)[] = [];
    let state = false;
    window.matchMedia = (q: string) =>
      ({
        get matches() {
          return state;
        },
        media: q,
        onchange: null,
        addEventListener: (_e: string, fn: () => void) => {
          listeners.push(fn);
        },
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }) as unknown as MediaQueryList;

    const mqHook = renderHook(() => useMediaQuery('(min-width: 64em)'));
    expect(mqHook.result.current).toBe(false);
    act(() => {
      state = true;
      listeners.forEach((fn) => fn());
    });
    expect(mqHook.result.current).toBe(true);
    mqHook.unmount();

    const pollHook = renderHook(() => usePollWindow());
    expect(pollHook.result.current).toBe(true);
    act(() => {
      vi.advanceTimersByTime(POLL_WINDOW_MS + 100);
    });
    expect(pollHook.result.current).toBe(false);
    pollHook.unmount();

    // Route focus ignores initial load and focuses main h1 after navigation
    document.body.innerHTML = '<main><h1 tabindex="-1">Page Title</h1></main>';
    const h1 = document.querySelector<HTMLElement>('main h1')!;
    const focusSpy = vi.spyOn(h1, 'focus');
    const routerWrapper = ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={['/a']} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        {children}
      </MemoryRouter>
    );
    const rf = renderHook(
      () => {
        useRouteFocus();
        return useNavigate();
      },
      { wrapper: routerWrapper },
    );
    expect(focusSpy).not.toHaveBeenCalled();
    act(() => {
      rf.result.current('/b');
    });
    expect(focusSpy).toHaveBeenCalledTimes(1);
    rf.unmount();
  });
});

describe('Zustand stores (auth, theme, toast) and lib formatting/logging', () => {
  beforeEach(() => {
    useAuth.setState({ session: null, expired: false, notice: null, signedOut: false });
    useToasts.setState({ toasts: [] });
    sessionStorage.clear();
    localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('decodes JWTs, checks roles, handles signOut/expire, and ignores malformed tokens', () => {
    expect(decodeToken('malformed')).toBeNull();
    useAuth.getState().signIn('malformed');
    expect(useAuth.getState().session).toBeNull();

    useAuth.getState().signIn(makeJwt('u-1', ['researcher']));
    expect(useAuth.getState().hasRole('researcher')).toBe(true);
    expect(useAuth.getState().hasRole('curator')).toBe(false);
    useAuth.getState().expire();
    expect(useAuth.getState().expired).toBe(true);
    useAuth.getState().signOut('Signed out');
    expect(useAuth.getState().session).toBeNull();
    expect(useAuth.getState().notice).toBe('Signed out');
    expect(useAuth.getState().signedOut).toBe(true);
  });

  it('auto-dismisses success/info toasts after 5 s, keeps error toasts until dismissed, and switches theme', () => {
    vi.useFakeTimers();
    toast.success('Saved');
    toast.info('Heads up');
    toast.error('Failed', 'Details');
    expect(useToasts.getState().toasts).toHaveLength(3);

    act(() => {
      vi.advanceTimersByTime(5100);
    });
    expect(useToasts.getState().toasts).toHaveLength(1);
    expect(useToasts.getState().toasts[0].kind).toBe('error');
    useToasts.getState().dismiss(useToasts.getState().toasts[0].id);
    expect(useToasts.getState().toasts).toHaveLength(0);

    useTheme.getState().setTheme('light');
    expect(useTheme.getState().theme).toBe('light');
    useTheme.getState().setScheme('system');
    expect(useTheme.getState().scheme).toBe('system');
    useTheme.getState().setTextSize('larger');
    expect(useTheme.getState().textSize).toBe('larger');
  });

  it('formats labels, dates and logs info/error', () => {
    expect(modelLabel({ model: 'surrogate', version: '0.1.0' })).toBe('Surrogate 0.1.0');
    expect(trainingDataLabel({ trainedOn: { name: 'ABC', licence: { code: 'CC-BY-4.0' } } })).toBe('ABC · CC-BY-4.0');
    expect(resultLabel({ id: '12345678-abcd' })).toBe('12345678');
    expect(formatDay('2026-11-20T14:02:00Z')).toContain('2026');
    expect(formatDate('2026-11-20T14:02:00Z')).toContain('2026');

    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    logger.info('ok', { a: 1 });
    logger.error('boom');
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(errSpy).toHaveBeenCalledTimes(1);
  });
});
