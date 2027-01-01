import { createElement, lazy, type ComponentType } from 'react';
import { logger } from './logger';

/** Waits before the second and the third try. */
export const RETRY_AFTER_MS = [400, 1500];

/**
 * Loads the file of a page and tries again if the connection drops for a moment. Without this, one lost request between
 * "job finished" and the result page replaced the whole interface by an error screen (usability test, problem UP-02).
 */
export async function loadWithRetry<T>(load: () => Promise<T>, waits: number[] = RETRY_AFTER_MS): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await load();
    } catch (e) {
      logger.error('page file not loaded', { attempt: i + 1, reason: (e as Error).message });
      if (i >= waits.length) throw e;
      await new Promise((r) => setTimeout(r, waits[i]));
    }
  }
}

const failed = new Set<() => void>();

/**
 * React.lazy remembers a failure for good, so a page that was lost once would stay lost until a reload. The error
 * boundary calls this when the user goes to another address: the next visit asks for the file again.
 */
export function forgetFailedPages(): void {
  failed.forEach((renew) => renew());
  failed.clear();
}

/** A page as a separate chunk, loaded when its route is opened. */
export function lazyPage<K extends string>(
  load: () => Promise<Record<K, ComponentType>>,
  name: K,
  waits?: number[],
): ComponentType {
  const make = () =>
    lazy(async () => {
      try {
        return { default: (await loadWithRetry(load, waits))[name] };
      } catch (e) {
        failed.add(() => (Page = make()));
        throw e;
      }
    });
  let Page = make();
  return function LazyPage() {
    return createElement(Page);
  };
}
