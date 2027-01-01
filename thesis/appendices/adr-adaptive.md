# Adaptive user interface: decision record and checklist {.appendix #app:adr-adaptive}

**Status.** Accepted on 26 November 2026; corrections for very small screens on 30 November 2026.

**Context.** Results are compared at a desk, but the state of a batch is often checked on the way, and a link to a public result may be opened on any device. All functions must therefore exist on every screen. Some users enlarge the text, and the layout must follow.

**Decision.** There is one application for all devices. Style rules adapt it to the width of the window, with eight limits from 22 em (a watch) to 210 em (a 4K monitor). The unit em is the text size of the browser: if a user enlarges the text, the layout changes as if the screen were smaller, and nothing is cut off.

- *Navigation.* From 64 em, a menu stands at the side. On narrower screens there is a tab bar at the bottom, in reach of the thumb; below 22 em it shows only symbols. On a foldable device the content is placed on both sides of the fold.
- *Detection.* The program determines the type of device, its orientation, the kind of pointer, the pixel density and a divided (foldable) screen, and reacts when they change. It uses the properties of the screen, not the name of the browser, which is unreliable and says nothing about a resized window.
- *Touch.* On touch screens every link and button measures at least 44 × 44 pixels. When the on-screen keyboard opens, the tab bar disappears and the active field moves into view.
- *Settings.* The user chooses a dark theme, a light theme or that of the device, and one of three text sizes. The choice is kept in the browser and applied before the page is first drawn.
- *Design system.* A public page shows every component in its states, the colours with their contrast, and the limits.

@@tbl:ad-alt, @@tbl:ad-lim and @@tbl:ad-check contain the alternatives, limitations and requirements.

:::table tbl:ad-alt Alternatives for the adaptation

| Alternative | Advantage | Disadvantage | Why not chosen |
|:------------------|:-------------------|:-----------------------|:-----------------------|
| Separate mobile page or application | Layout made for the phone | Two programs that drift apart | The tasks are the same everywhere |
| Limits in pixels | Common practice | Ignore the text size of the user | Enlarged text would overflow |
| Detection by the name of the browser on the server | Known before the page is drawn | Unreliable; misses rotation and resizing | The properties of the screen are exact |
| Settings stored in the account | Same on every device | Needs a change of the interface and a page for the account | Kept in the browser for now |

:::

**Consequences.** *Positive:* every new function works on all devices without a second program; button size, themes, detection and accessibility are checked automatically after each change. *Negative:* foldable devices and real keyboards cannot be checked automatically. *Neutral:* on the smallest screens the choice of the text size has no effect; the zoom of the browser still works.

**Check of the layout.** On 30 November, a script opened 15 pages in 11 window sizes, from 200 × 240 to 3840 × 2160 pixels, and looked for content outside the window, cut text and small buttons. It found no problem, also with text enlarged to 125%. The script is run by hand. The pages for analytics and the assistant were added later: the pipeline tests their functions and accessibility, but their layout was not checked by the script.

:::table tbl:ad-lim Known limitations of the adaptation

| Limitation | Effect | Possible solution |
|:-----------------------------|:-----------------------------|:-----------------------------|
| No test on a real foldable device | The behaviour is only expected from the standard | Test on a device or in an emulator |
| The keyboard was only simulated | Behaviour on individual phones may differ | Manual test on Android and iOS |
| The complete check of the layout is not part of the pipeline; two later pages were not checked | A cut text there could stay unnoticed | Run the script for all pages in the pipeline |
| Automatic tests use only Chromium | Safari and Firefox are not covered | Add two browsers to the tests |

:::

{{paths}} The detailed documentation is in docs/adaptive/README.md.

:::table tbl:ad-check Requirements of the criterion Adaptive UI

| Requirement | Status | Where | How to check |
|:-----------------------|:-------|:----------------------------|:----------------------------|
| Minimum: phone, tablet, desktop, both orientations | Met | docs/adaptive/adaptive-ui-specification.pdf; screens | web/scripts/adaptive-audit.mjs |
| No overlapping or cut content | Met | web/src/styles.css | The same script |
| Relative units | Met | web/tailwind.config.js | Read |
| Zoom and settings of the system | Met | 200% zoom and a width of 320 pixels in the script | The same script |
| Buttons of at least 44 pixels | Met | web/src/styles.css | web/e2e/adaptive.spec.ts |
| Contrast of at least 4.5:1, common colours and type, symbols and plots without distortion | Met | Colour variables in styles.css | Page /design-system; accessibility.spec.ts |
| Grid, navigation always visible | Met | web/src/components/layout/app-shell.tsx | Resize the window |
| Maximum: any screen | Partly | Watch, 4K and ultra-wide checked; foldable not on a device | docs/adaptive/screens |
| Automatic detection; layout rebuilt when the size changes | Met | web/src/lib/use-device.ts, styles.css | adaptive.spec.ts; rotate a phone |
| Design system | Met | web/src/pages/design-system.tsx | Page /design-system |
| Two themes; vector symbols; settings of the user | Met | web/src/features/display/display-settings.tsx | adaptive.spec.ts |
| Use with one hand | Met | Tab bar in app-shell.tsx | Open the page on a phone |
| Keyboard covers nothing | Partly | use-device.ts | Simulated in adaptive.spec.ts |
| Document with labelled pages, three devices, component states | Met | docs/adaptive/adaptive-ui-specification.pdf | 19 pages |

:::
