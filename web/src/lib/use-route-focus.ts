import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

/** Moves the focus to the h1 of the page; waits up to a second for a page that is still loading. */
export function focusPageHeading(): void {
  let tries = 0;
  const tick = () => {
    const h1 = document.querySelector<HTMLElement>('main h1');
    if (h1) h1.focus({ preventScroll: false });
    else if (tries++ < 20) window.setTimeout(tick, 50);
  };
  tick();
}

/**
 * After a navigation inside the app, moves the focus to the h1 of the new page, so keyboard and screen-reader
 * users start at the top of the new content (WCAG 2.4.3). The first page of a visit is left alone.
 */
export function useRouteFocus() {
  const { pathname } = useLocation();
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    focusPageHeading();
  }, [pathname]);
}
