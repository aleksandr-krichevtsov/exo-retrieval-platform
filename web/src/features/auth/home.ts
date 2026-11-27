import type { Role } from '@/api/types';

/** Start page after sign-in (UX spec S3 step 1): researchers open My results, curators and administrators the registry. */
export const homeOf = (roles: Role[]) => (roles.includes('researcher') ? '/results' : '/registry');

export const ROLE_LABEL: Record<Role, string> = {
  researcher: 'Researcher',
  curator: 'Curator',
  admin: 'Administrator',
};
