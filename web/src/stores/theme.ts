import { create } from 'zustand';

export type Theme = 'dark' | 'light';
/** The user's choice: a theme, or "system" to follow the colour scheme of the device. */
export type Scheme = Theme | 'system';
/** Text size of the whole interface (Adaptive UI: the user can change the display scale). */
export type TextSize = 'standard' | 'large' | 'larger';

export const TEXT_SCALE: Record<TextSize, number> = { standard: 1, large: 1.125, larger: 1.25 };

const systemTheme = (): Theme => (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
const read = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable: the choice lasts until reload */
  }
};

interface DisplayState {
  /** Theme shown now. */
  theme: Theme;
  scheme: Scheme;
  textSize: TextSize;
  setScheme: (s: Scheme) => void;
  /** Shortcut of the sidebar switch: choose Space or Science. */
  setTheme: (t: Theme) => void;
  setTextSize: (t: TextSize) => void;
}

const savedScheme = read('exo-theme');
const savedSize = read('exo-text-size');

/**
 * Display settings: Space (dark) or Science (light) theme, or the device's scheme; text size. Both are applied to
 * <html> (data-theme, --text-scale) and remembered in localStorage; index.html applies them before the first paint.
 */
export const useTheme = create<DisplayState>((set, get) => ({
  theme: (document.documentElement.dataset.theme as Theme) === 'light' ? 'light' : 'dark',
  scheme: savedScheme === 'light' || savedScheme === 'dark' || savedScheme === 'system' ? savedScheme : 'system',
  textSize: savedSize === 'large' || savedSize === 'larger' ? savedSize : 'standard',
  setScheme: (scheme) => {
    const theme = scheme === 'system' ? systemTheme() : scheme;
    document.documentElement.dataset.theme = theme;
    write('exo-theme', scheme);
    set({ scheme, theme });
  },
  setTheme: (t) => get().setScheme(t),
  setTextSize: (textSize) => {
    document.documentElement.style.setProperty('--text-scale', String(TEXT_SCALE[textSize]));
    write('exo-text-size', textSize);
    set({ textSize });
  },
}));

// "Follow the device": react when the device switches between light and dark.
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', () => {
  if (useTheme.getState().scheme === 'system') useTheme.getState().setScheme('system');
});
