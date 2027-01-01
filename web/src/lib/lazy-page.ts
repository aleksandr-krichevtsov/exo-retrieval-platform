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

const RELOADED = 'exo.page-reloaded';

/** A browser may block the storage; that must not stop a page from opening. */
function forgetReload(): void {
  try {
    sessionStorage.removeItem(RELOADED);
  } catch {
    // Without the storage there is no reload either (see reloadForLostPage).
  }
}

/**
 * Some browsers (Chromium 153, which runs our browser tests in CI, among them) remember a failed import() until the
 * document is loaded again, so there the tries above fail without a new request. When the server answers, one reload
 * brings the file. Never twice in a row (a file that is really broken must end in a message, not in a loop), not
 * without a connection (the browser's own error page would replace the application), not after the user has left the
 * page that failed (what he typed since would be lost), and not where the storage for the guard is blocked.
 */
export async function reloadForLostPage(
  stayed: () => boolean = () => true,
  reload: () => void = () => window.location.reload(),
): Promise<boolean> {
  try {
    if (sessionStorage.getItem(RELOADED)) return false;
    const answer = await fetch('/', { method: 'HEAD', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!answer.ok || !stayed()) return false;
    sessionStorage.setItem(RELOADED, '1');
  } catch {
    return false;
  }
  reload();
  return true;
}

const failed = new Set<() => void>();

/**
 * React.lazy remembers a failure for good, so a page that was lost once would stay lost until a reload. The error
 * boundary calls this when the user goes to another address: the next visit asks for the file again.
 */
export function forgetFailedPages(): void {
  failed.forEach((renew) => renew());
  failed.clear();
  forgetReload();
}

/** A page as a separate chunk, loaded when its route is opened. */
export function lazyPage<K extends string>(
  load: () => Promise<Record<K, ComponentType>>,
  name: K,
  waits?: number[],
  recover: (stayed: () => boolean) => Promise<boolean> = reloadForLostPage,
): ComponentType {
  const make = () =>
    lazy(async () => {
      const address = window.location.pathname;
      const stayed = () => window.location.pathname === address;
      try {
        const module = await loadWithRetry(load, waits);
        forgetReload();
        return { default: module[name] };
      } catch (e) {
        // The document is being replaced: the skeleton stays until then.
        if (await recover(stayed)) return new Promise<never>(() => {});
        // Somebody who has left has no message to react to: the next visit asks for the file at once.
        if (stayed()) failed.add(() => (Page = make()));
        else Page = make();
        throw e;
      }
    });
  let Page = make();
  return function LazyPage() {
    return createElement(Page);
  };
}
