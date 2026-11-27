import { useEffect, useSyncExternalStore } from 'react';

export type DeviceClass = 'watch' | 'phone' | 'tablet' | 'desktop' | 'large';
export interface DeviceInfo {
  device: DeviceClass;
  orientation: 'portrait' | 'landscape';
  pointer: 'coarse' | 'fine';
  /** Device pixel ratio (pixel density), e.g. 1, 2, 3. */
  dpr: number;
  /** Width / height of the viewport, rounded to 2 decimals. */
  aspect: number;
  width: number;
  height: number;
  /** A foldable screen spread over two segments (Viewport Segments API), when the browser reports it. */
  folded: boolean;
}

// The same em breakpoints as the CSS (tailwind.config.js, styles.css). Media queries in em use the text size of the
// browser, so matchMedia keeps this classification in step with the layout even when the default is not 16 px.
const mq = (q: string) => matchMedia(q).matches;
function classify(): DeviceClass {
  if (mq('(max-width: 21.99em)')) return 'watch';
  // A phone has a short side under 30em (480 px) in either orientation, so a phone held sideways stays a phone.
  if (mq('(max-width: 29.99em), (max-height: 29.99em)')) return 'phone';
  if (mq('(max-width: 63.99em)') || (mq('(pointer: coarse)') && mq('(max-height: 63.99em)'))) return 'tablet';
  return mq('(min-width: 160em)') ? 'large' : 'desktop';
}
const SEGMENTS = '(horizontal-viewport-segments: 2), (vertical-viewport-segments: 2)';

let cached: DeviceInfo | null = null;
function read(): DeviceInfo {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const next: DeviceInfo = {
    device: classify(),
    orientation: height >= width ? 'portrait' : 'landscape',
    pointer: mq('(pointer: coarse)') ? 'coarse' : 'fine',
    dpr: Math.round((window.devicePixelRatio || 1) * 100) / 100,
    aspect: Math.round((width / Math.max(height, 1)) * 100) / 100,
    width,
    height,
    folded: mq(SEGMENTS),
  };
  // Keep the same object while nothing changed, so React does not re-render.
  if (cached && JSON.stringify(cached) === JSON.stringify(next)) return cached;
  cached = next;
  return next;
}

function subscribe(onChange: () => void) {
  const fixed = ['(pointer: coarse)', '(orientation: portrait)', SEGMENTS].map((q) => matchMedia(q));
  // Pixel density: a query for the current density fires once when it changes (another screen, browser zoom); it is
  // then set up again for the new density.
  let density: MediaQueryList | null = null;
  const onDensity = () => {
    density?.removeEventListener?.('change', onDensity);
    density = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    density.addEventListener?.('change', onDensity);
    onChange();
  };
  density = matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
  density.addEventListener?.('change', onDensity);
  window.addEventListener('resize', onChange);
  fixed.forEach((m) => m.addEventListener?.('change', onChange));
  return () => {
    window.removeEventListener('resize', onChange);
    fixed.forEach((m) => m.removeEventListener?.('change', onChange));
    density?.removeEventListener?.('change', onDensity);
  };
}

/**
 * Automatic device detection (Adaptive UI): screen class (width, and the short side for phones), orientation, pointer
 * type, pixel density, aspect ratio and a foldable screen with two segments. Updated on resize, rotation and a change
 * of pointer, density or segments. The layout itself is done with CSS; this is for the few places where code must
 * know the device (plot proportions, Display settings).
 */
export function useDevice(): DeviceInfo {
  return useSyncExternalStore(subscribe, read, read);
}

/** Writes the detected device to <html data-device data-orientation data-pointer data-dpr>, for CSS and for tests. */
export function useDeviceAttributes() {
  const d = useDevice();
  useEffect(() => {
    const el = document.documentElement.dataset;
    el.device = d.device;
    el.orientation = d.orientation;
    el.pointer = d.pointer;
    el.dpr = String(d.dpr);
    el.folded = String(d.folded);
  }, [d]);
}

/**
 * On-screen keyboard: when it opens, the visual viewport becomes much shorter than the layout viewport. Then
 * <html data-keyboard="open"> hides the bottom tab bar (it would sit on top of the keyboard and cover the field) and
 * the focused field is scrolled into view. With `interactive-widget=resizes-content` (index.html) browsers that
 * support it resize the page instead, and this is a fallback for the others.
 */
export function useKeyboardAware() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const update = () => {
      // Pinch-zoom also makes the visual viewport shorter; only an unzoomed viewport that lost more than 150 px
      // is taken as an open keyboard.
      const open = vv.scale < 1.01 && window.innerHeight - vv.height > 150 && mq('(pointer: coarse)');
      document.documentElement.dataset.keyboard = open ? 'open' : 'closed';
      const el = document.activeElement;
      if (open && el instanceof HTMLElement && el.matches('input, textarea, select')) {
        el.scrollIntoView({ block: 'center' });
      }
    };
    vv.addEventListener('resize', update);
    return () => vv.removeEventListener('resize', update);
  }, []);
}
