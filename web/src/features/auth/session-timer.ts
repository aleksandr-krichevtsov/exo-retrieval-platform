import { useEffect } from 'react';
import { useAuth } from '@/stores/auth';

/** Opens the sign-in dialog when the token expires (UX spec S1-E2); the page and its form stay as they are. */
export function useSessionTimer() {
  const expiresAt = useAuth((s) => s.session?.expiresAt);
  const expire = useAuth((s) => s.expire);
  useEffect(() => {
    if (!expiresAt) return;
    const t = setTimeout(expire, Math.max(0, expiresAt - Date.now()));
    return () => clearTimeout(t);
  }, [expiresAt, expire]);
}
