import { useEffect, useState } from 'react';

/** Automatic refresh stops after this time; a job left waiting (for example after a service restart) is not polled forever. */
export const POLL_WINDOW_MS = 10 * 60_000;

/** True while the page may still refresh automatically: for 10 minutes after it was opened. */
export function usePollWindow(): boolean {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => setOpen(false), POLL_WINDOW_MS);
    return () => window.clearTimeout(t);
  }, []);
  return open;
}
