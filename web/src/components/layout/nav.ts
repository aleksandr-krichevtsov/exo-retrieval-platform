import {
  Activity,
  ChartColumn,
  Database,
  FilePlus2,
  Layers,
  List,
  MessagesSquare,
  Settings,
  type LucideIcon,
} from 'lucide-react';
import type { Role } from '@/api/types';

export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles: Role[];
  /** Shown under the "Administration" heading of the sidebar. */
  admin?: boolean;
}

/** Sections of the sidebar and the roles that see them (UX spec, Section 4, "What each role sees"). */
export const NAV: NavItem[] = [
  { to: '/retrieve', label: 'New retrieval', icon: FilePlus2, roles: ['researcher'] },
  { to: '/results', label: 'My results', icon: List, roles: ['researcher'] },
  { to: '/batches', label: 'Batches', icon: Layers, roles: ['researcher'] },
  { to: '/registry', label: 'Registry', icon: Database, roles: ['curator', 'admin'] },
  { to: '/reports', label: 'Reports', icon: ChartColumn, roles: ['researcher', 'curator', 'admin'] },
  { to: '/analytics', label: 'Live analytics', icon: Activity, roles: ['researcher', 'curator', 'admin'] },
  { to: '/assistant', label: 'Assistant', icon: MessagesSquare, roles: ['researcher', 'curator', 'admin'] },
  { to: '/admin/models', label: 'Models and data', icon: Settings, roles: ['admin'], admin: true },
];

export const navFor = (roles: Role[]) => NAV.filter((n) => n.roles.some((r) => roles.includes(r)));
