import { useCallback, useEffect, useRef, useState } from 'react';
import {
  streamAnalytics,
  type AnalyticsQueryParams,
  type AnalyticsSnapshot,
  type AnalyticsStreamFrame,
} from '@/api/analytics';
import { ApiError } from '@/api/client';

export type StreamConnectionState = 'connecting' | 'live' | 'reconnecting' | 'disconnected';

export interface AnalyticsStreamState {
  connectionState: StreamConnectionState;
  snapshot: AnalyticsSnapshot | null;
  lastUpdatedAt: string | null;
  liveUpdatesReceived: number;
  reconnectAttempt: number;
  errorMessage: string | null;
  paused: boolean;
  setPaused: (paused: boolean) => void;
  reconnectNow: () => void;
}

export function backoffDelayMs(attempt: number, baseMs = 1000, maxMs = 3_000, jitter = 0.2): number {
  const exp = Math.min(maxMs, baseMs * 2 ** Math.max(0, attempt - 1));
  const spread = exp * jitter;
  return Math.round(exp + (Math.random() * 2 - 1) * spread);
}

/**
 * Maintains a continuous authenticated SSE connection to `/api/analytics/v1/stream` with
 * exponential backoff reconnection, heartbeat liveness watchdog, browser online recovery,
 * and snapshot resync on reconnect.
 * Zero polling timers are used: all updates arrive directly over the SSE push stream.
 */
export function useAnalyticsStream(
  params: AnalyticsQueryParams,
  opts: { baseRetryMs?: number; maxRetryMs?: number; connectTimeoutMs?: number; stallTimeoutMs?: number } = {},
): AnalyticsStreamState {
  const baseRetryMs = opts.baseRetryMs ?? 1000;
  const maxRetryMs = opts.maxRetryMs ?? 3_000;
  const connectTimeoutMs = opts.connectTimeoutMs ?? 5_000;
  const stallTimeoutMs = opts.stallTimeoutMs ?? 10_000;

  const [connectionState, setConnectionState] = useState<StreamConnectionState>('connecting');
  const [snapshot, setSnapshot] = useState<AnalyticsSnapshot | null>(null);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);
  const [liveUpdatesReceived, setLiveUpdatesReceived] = useState(0);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [trigger, setTrigger] = useState(0);

  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const latestSnapshotRef = useRef<AnalyticsSnapshot | null>(null);

  const handleSetPaused = useCallback((next: boolean) => {
    setPaused(next);
    if (!next && latestSnapshotRef.current) {
      setSnapshot(latestSnapshotRef.current);
    }
  }, []);

  const reconnectNow = useCallback(() => {
    setReconnectAttempt(0);
    setErrorMessage(null);
    setTrigger((n) => n + 1);
  }, []);

  const { window: win, modelVersionId, eventType, reliability } = params;

  useEffect(() => {
    let active = true;
    let controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;

    const connect = async () => {
      if (!active) return;
      const currentController = new AbortController();
      controller = currentController;
      setConnectionState(attempt === 0 ? 'connecting' : 'reconnecting');

      const onFrame = (frame: AnalyticsStreamFrame) => {
        if (!active || currentController.signal.aborted) return;
        attempt = 0;
        setConnectionState('live');
        setReconnectAttempt(0);
        setErrorMessage(null);
        latestSnapshotRef.current = frame.snapshot;
        setLastUpdatedAt(frame.snapshot.generatedAt);
        if (frame.type === 'update') {
          setLiveUpdatesReceived((n) => n + 1);
        }
        if (!pausedRef.current || frame.type === 'snapshot') {
          setSnapshot(frame.snapshot);
        }
      };

      try {
        await streamAnalytics(
          { window: win, modelVersionId, eventType, reliability },
          onFrame,
          currentController.signal,
          { connectTimeoutMs, stallTimeoutMs },
        );
        if (!active || currentController.signal.aborted) return;
        // Stream ended cleanly from server side (e.g. proxy timeout or service restart) -> reconnect & resync.
        attempt += 1;
        setReconnectAttempt(attempt);
        setConnectionState('reconnecting');
        setErrorMessage('The live analytics stream closed unexpectedly. Reconnecting automatically…');
        const delay = backoffDelayMs(attempt, baseRetryMs, maxRetryMs);
        timer = setTimeout(() => void connect(), delay);
      } catch (err) {
        if (!active || currentController.signal.aborted) return;
        if (err instanceof ApiError && err.status === 401) {
          setConnectionState('disconnected');
          setErrorMessage('Your session expired. Sign in again to resume live analytics.');
          return;
        }
        attempt += 1;
        setReconnectAttempt(attempt);
        setConnectionState('reconnecting');
        const msg = err instanceof Error ? err.message : 'Unable to reach the live analytics stream.';
        setErrorMessage(msg);
        const retryAfterMs = err instanceof ApiError && err.retryAfter ? err.retryAfter * 1000 : null;
        const delay = retryAfterMs ?? backoffDelayMs(attempt, baseRetryMs, maxRetryMs);
        timer = setTimeout(() => void connect(), delay);
      }
    };

    const onOnline = () => {
      if (!active) return;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      controller.abort();
      attempt = 0;
      void connect();
    };
    const onOffline = () => {
      if (!active) return;
      if (timer) {
        clearTimeout(timer);
        timer = undefined;
      }
      controller.abort();
      setConnectionState('disconnected');
      setErrorMessage('Browser is offline. Live analytics will reconnect once network access returns.');
    };

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    void connect();

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      controller.abort();
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [win, modelVersionId, eventType, reliability, baseRetryMs, maxRetryMs, connectTimeoutMs, stallTimeoutMs, trigger]);

  return {
    connectionState,
    snapshot,
    lastUpdatedAt,
    liveUpdatesReceived,
    reconnectAttempt,
    errorMessage,
    paused,
    setPaused: handleSetPaused,
    reconnectNow,
  };
}
