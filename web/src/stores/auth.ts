import { create } from 'zustand';
import type { Role } from '@/api/types';

export interface Session {
  token: string;
  userId: string;
  roles: Role[];
  expiresAt: number;
}

interface AuthState {
  session: Session | null;
  /**
   * True when the token has expired or was rejected while the user was working. The page stays as it is and a
   * sign-in dialog opens over it; after signing in the user continues at the same step (UX spec S1-E2).
   */
  expired: boolean;
  /** Message shown on the sign-in page after signing out. */
  notice: string | null;
  /**
   * True after the user signed out. The route guard then does not remember the page to return to, so the next
   * user who signs in on this tab starts on the own start page, not on the previous user's page.
   */
  signedOut: boolean;
  signIn: (token: string) => void;
  signOut: (notice?: string) => void;
  expire: () => void;
  hasRole: (...roles: Role[]) => boolean;
}

const KEY = 'exo-session';

/** Reads the user, the roles and the expiry from the token. The signature is checked by the server, not here. */
export function decodeToken(token: string): Session | null {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return { token, userId: String(payload.sub), roles: payload.roles ?? [], expiresAt: Number(payload.exp) * 1000 };
  } catch {
    return null;
  }
}

function load(): Session | null {
  try {
    const raw = sessionStorage.getItem(KEY);
    const s = raw ? decodeToken(raw) : null;
    return s && s.expiresAt > Date.now() ? s : null;
  } catch {
    return null;
  }
}

function persist(token: string | null) {
  try {
    if (token) sessionStorage.setItem(KEY, token);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* private mode: the session lasts until reload */
  }
}

/**
 * Global state of the signed-in user. The token is kept in sessionStorage: it survives a page reload but not
 * closing the tab, and is never written into the code or the repository.
 */
export const useAuth = create<AuthState>((set, get) => ({
  session: load(),
  expired: false,
  notice: null,
  signedOut: false,
  signIn: (token) => {
    const session = decodeToken(token);
    if (!session) return;
    persist(token);
    set({ session, expired: false, notice: null, signedOut: false });
  },
  signOut: (notice) => {
    persist(null);
    set({ session: null, expired: false, notice: notice ?? null, signedOut: true });
  },
  expire: () => {
    if (get().session && !get().expired) set({ expired: true });
  },
  hasRole: (...roles) => !!get().session?.roles.some((r) => roles.includes(r)),
}));
