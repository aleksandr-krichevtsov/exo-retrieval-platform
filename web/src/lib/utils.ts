import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Numbers in tables: whole numbers from 100, otherwise at most 2 decimals; a real minus sign; no trailing zeros. */
export function formatNumber(n: number): string {
  const s = Math.abs(n) >= 100 ? n.toFixed(0) : Number(n.toFixed(2)).toString();
  return s.replace('-', '−');
}

/** Intervals are written "a to b": a dash between two negative numbers is easy to misread (UX spec, section 9). */
export function formatInterval(low: number, high: number): string {
  return `${formatNumber(low)} to ${formatNumber(high)}`;
}

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** "20 Nov 2026". */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** "20 Nov 2026, 14:02 UTC": run times are given in UTC, as in the provenance record. */
export function formatUtc(iso: string): string {
  const d = new Date(iso);
  const day = d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  return `${day}, ${time} UTC`;
}

/** Duration between two instants: "0.4 s", "12 s", "3 min 5 s". */
export function formatDuration(startIso: string, endIso: string): string {
  const s = Math.max(0, (Date.parse(endIso) - Date.parse(startIso)) / 1000);
  if (s < 0.05) return 'under 0.1 s';
  if (s < 10) return `${Number(s.toFixed(1))} s`;
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.floor(s / 60);
  return `${m} min ${Math.round(s - m * 60)} s`;
}

export function shortHash(h: string): string {
  return `${h.slice(0, 4)}…${h.slice(-4)}`;
}

export function downloadText(content: string, fileName: string, mediaType: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mediaType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  URL.revokeObjectURL(url);
}
