## Adaptive user interface {#sec:adr-adaptive}

**Context.** Results are compared at a desk, but a batch can be checked on a phone, so all functions must work on every device.

**Decision.** One application adapts its layout to the width of the screen, from a watch to a 4K monitor. The limits are in units of the text size. Wide screens have a side menu, narrower ones a tab bar at the bottom. Device type, orientation and touch input are detected; touch controls measure at least 44 × 44 pixels. Users choose the theme and the text size.

**Alternatives.** A separate mobile version would need a second code base. Limits in pixels would ignore enlarged text.

**Requirements** (@@app:adr-adaptive)**.** Three device types, design system. Axe-core found no violation of the WCAG 2.1 AA rules it can check (17 pages, two themes, desktop and phone). *Limitation:* foldable screens and the on-screen keyboard were not tested on real devices.
