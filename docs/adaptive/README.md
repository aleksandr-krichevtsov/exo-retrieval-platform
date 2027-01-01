# Criterion: Adaptive UI

## Status

- **Status:** Accepted
- **Date:** 2026-11-26
- **Document for reviewers:** [adaptive-ui-specification.pdf](adaptive-ui-specification.pdf) (19 pages): devices and
  breakpoints, grid, layouts per device with screenshots, navigation per device, display settings, touch and keyboard,
  component library with states, contrast, checks.
- **About the screenshots:** they show the built interface running on the local stack, not mockups. Users, spectra and
  results are invented test data; parameter values come from the inference stub while the model is being trained, so
  they are not scientific results.

## Context

The platform is used at a desk (researchers comparing results, curators exporting them) and away from it (checking
whether a batch has finished, opening a shared result from a link). The Adaptive UI criterion asks for three device
types with their orientations at the minimum level and, at the maximum level, any screen type, automatic device
detection, a design system, light and dark themes, user display settings, a layout that rebuilds on resize, one-hand
use with bottom navigation and an on-screen keyboard that does not cover the interface.

## Decision

One React application, adapted with CSS first:

- **Breakpoints in em** of the browser text size: 22em (watch), 40em, 48em, 64em, 80em, 90em, 160em (QHD) and 210em
  (4K, ultrawide), and a two-segment media query for foldable screens. Text, spacing and layout sizes are in rem
  (px only for hairline details such as borders and the focus outline), so the layout follows the browser text size,
  zoom and the Display settings.
- **Navigation per device:** sidebar from 64em; below it a top bar with the user menu and a bottom tab bar in the thumb
  zone; icons only below 22em; on a foldable screen opened flat the phone navigation, so the content is centred over
  the fold.
- **Device detection** (`web/src/lib/use-device.ts`): screen class (watch, phone, tablet, desktop, large; a watch is narrower than
  22em, which also covers 320 px phones; a phone is a screen with a short side under 30em, so it stays a phone in
  landscape), orientation, pointer type, pixel density,
  aspect ratio and screen segments, with the same em media queries as the CSS; updated on resize, rotation and a change
  of pointer, density or segments; written on every page to `<html data-device data-orientation data-pointer data-dpr
  data-folded>`.
- **Display settings** (`web/src/features/display/display-settings.tsx`): theme Space, Science or same as the device;
  text size 100 %, 112.5 % or 125 %. Kept in the browser and applied before the first paint by the inline script of
  `index.html` (allowed by the Content Security Policy through its hash).
- **Touch:** on a coarse pointer every link and button is at least 44 × 44 px (`web/src/styles.css`).
- **On-screen keyboard:** `interactive-widget=resizes-content` in the viewport meta tag, and a `visualViewport` fallback
  that hides the tab bar and scrolls the focused field into view (pinch-zoom is not taken for the keyboard).
- **Safe areas:** with `viewport-fit=cover`, `env(safe-area-inset-*)` keeps the bars and the side padding clear of the
  status bar, the home indicator and a notch.
- **Design system:** the public page `/design-system` renders the real components in their states, the colour tokens
  with contrast computed in the browser, and the breakpoints.

## Alternatives Considered

| Option | Pros | Cons | Why not chosen |
|---|---|---|---|
| Separate mobile site or app | Layout made for each device | Two code bases; features drift apart | The same tasks are done on every device |
| Breakpoints in px | Familiar | Do not follow the browser text size, so enlarged text overflows | em follows the user's text size (WCAG 1.4.4, 1.4.10) |
| Detect the device from the user agent on the server | Known before the first paint | Unreliable, misses window resizing and rotation | Media queries and a client hook react to the real viewport |
| Text size in the user account | Same on every device | Needs an API change; the account page is not built yet | Kept per browser; noted in Known Limitations |

## Consequences

**Positive:** one code base for all screens; the layout follows the user's text size and zoom; checks run automatically
on every change.

**Negative:** the foldable layout and the keyboard fallback cannot be checked in the automated tests on real hardware
(see Known Limitations).

## Implementation Details

| What | Where |
|---|---|
| Breakpoints, touch targets, large-screen text, foldable columns | `web/tailwind.config.js`, `web/src/styles.css` |
| Device detection and keyboard handling | `web/src/lib/use-device.ts` |
| Display settings and user menu | `web/src/features/display/display-settings.tsx`, `web/src/components/layout/app-shell.tsx` |
| Display settings store, first paint | `web/src/stores/theme.ts`, `web/index.html`, `web/security-headers.conf` |
| Spectrum plot proportions per device | `web/src/components/ui/spectrum-plot.tsx` |
| Result on a foldable screen | `web/src/features/results/result-view.tsx` |
| Design system page | `web/src/pages/design-system.tsx` (`/design-system`) |
| Tests | `web/e2e/adaptive.spec.ts`, `web/e2e/accessibility.spec.ts` |
| Audit and screenshots | `web/scripts/adaptive-audit.mjs`, `web/scripts/adaptive-screens.mjs` |
| Screenshots | [screens/](screens): all figures of the PDF, plus `qhd-result.jpg` (2560 × 1440) and `4k-result.jpg` (3840 × 2160), taken on 27.11 and not in the PDF |

### How to check

With the stack running (`docker compose up -d --build`, see the root README):

```bash
cd web
node scripts/adaptive-audit.mjs http://localhost:8081                 # expected: NO ISSUES
node scripts/adaptive-audit.mjs http://localhost:8081 --text=larger   # the same with text size 125 %
node scripts/adaptive-screens.mjs http://localhost:8081               # screenshots into docs/adaptive/screens (--only=name,... for some)
npm run test:e2e                                                      # includes e2e/adaptive.spec.ts
```

The audit opens 15 pages (three of them also as a user with two roles, who has the most sections and owns the test
batches, so the list of batches with rows and the page of a batch are opened as her) on 11 viewports
(phone portrait and landscape, tablet portrait and landscape, desktop 1440 × 900, 200 % zoom as a 720 × 450 viewport,
320 px reflow, watch 200 × 240, QHD 2560 × 1440, 4K 3840 × 2160, ultrawide 3440 × 1440) and reports page overflow,
content cut off in fixed bars, links and buttons under 44 px on touch screens, and pages without exactly one h1.

Results on 26 November 2026: audit **NO ISSUES** at standard and at 125 % text size (below 22em the text size choice is not applied, so there
the second run repeats the standard check). Run again on 30 November 2026 on freshly loaded test data, after
fixes (the batch pages are opened as their owner; on a watch, a long public identifier in the registry list and the
loading placeholder widened the page, and a status chip could run into the edge of a card): **NO ISSUES** at both
text sizes; end-to-end, axe-core and unit tests were run again with the same results: end-to-end **98 passed,
2 skipped** (the touch-only scenarios on the desktop profile); axe-core **0 violations** on 15 pages × 2 themes ×
2 devices; unit tests **44 passed**. These results are from before the Live analytics page (added on 16 December); the list of the audit script does not include it.

## Requirements Checklist

| # | Requirement (Adaptive UI rubric) | Status | Evidence / Notes |
|---|---|---|---|
| 1 | Three device types and orientations | ✅ | PDF Section 3; audit viewports |
| 2 | No overlapping or cut elements | ✅ | Audit: no overflow on any page and viewport |
| 3 | Relative units | ✅ | rem sizes, em breakpoints |
| 4 | Browser zoom | ✅ | 200 % zoom and 320 px reflow in the audit |
| 5 | Touch targets at least 44 × 44 px | ✅ | Audit and `e2e/adaptive.spec.ts` |
| 6 | Contrast at least 4.5:1; consistent palette and type | ✅ | PDF Section 8; all 16 token pairs pass in both themes |
| 7 | Responsive grid | ✅ | PDF Section 2 |
| 8 | Main navigation always available | ✅ | Sidebar or bottom tab bar on every device |
| 9 | Any screen type (4K, ultrawide, foldable, watch) | ⚠️ | Watch, QHD, 4K and ultrawide checked by the audit, with screenshots; foldable built to the Viewport Segments API, not tried on a device |
| 10 | Automatic device detection | ✅ | `use-device.ts`; e2e scenario |
| 11 | Design system | ✅ | `/design-system`; PDF Section 7 |
| 12 | Light and dark themes | ✅ | Space and Science |
| 13 | SVG icons | ✅ | Lucide icons and SVG plots |
| 14 | User display settings (scale, colour scheme) | ✅ | Display settings dialog; e2e scenarios |
| 15 | Layout rebuilt on resize | ✅ | Media queries and the device hook |
| 16 | One-hand use with bottom navigation | ✅ | Bottom tab bar on screens narrower than 64em (phones, tablets in portrait) |
| 17 | The keyboard does not cover elements | ⚠️ | Viewport meta and fallback; tested by simulation, not on a device |

Legend: ✅ fully implemented · ⚠️ implemented, with the limit stated · ❌ not implemented.

## Known Limitations

| Limitation | Impact | Potential Solution |
|---|---|---|
| Foldable layout not tried on a real device | Behaviour on a real foldable is not confirmed | Check on a foldable phone or in a browser that emulates screen segments |
| Keyboard fallback checked by simulation only | Behaviour of the on-screen keyboard is not confirmed on each phone browser | Manual check on Android and iOS devices |
| Automated checks use Chromium only | Safari and Firefox are not covered by the scripts | Add WebKit and Firefox projects to Playwright |
| Display settings are kept per browser | A user sets them again on another device | Store them in the account when the account page is built |
| Below 22em (watches and 320 px phones) the text size choice is not applied | Larger text would not fit; browser zoom still works | — (the dialog says so) |

## References

- Knowledge base: Adaptive UI criterion (diploma knowledge base).
- WCAG 2.2: 1.4.3 Contrast, 1.4.4 Resize Text, 1.4.10 Reflow, 1.4.11 Non-text Contrast, 2.5.8 Target Size:
  https://www.w3.org/TR/WCAG22/
- Viewport Segments API (MDN): https://developer.mozilla.org/en-US/docs/Web/API/Viewport_segments_API
- `interactive-widget` in the viewport meta tag: https://developer.chrome.com/blog/viewport-resize-behavior
- UX specification: [docs/ux/ux-specification.pdf](../ux/ux-specification.pdf); Front-end: [docs/frontend](../frontend/README.md).

## Use of AI tools

The author uses Claude (Anthropic) as an assistant for drafting code and documentation, running checks and review;
the author decides the design and reviews every change. See [Use of AI tools](../../README.md#use-of-ai-tools) in the root README.
