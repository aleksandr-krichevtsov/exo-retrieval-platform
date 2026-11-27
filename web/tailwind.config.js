/** Colours come from CSS variables (src/styles.css), so one set of classes serves both themes. */
const token = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    screens: { sm: '40em', md: '48em', lg: '64em', xl: '80em' },
    extend: {
      // Motion only answers an action or shows progress (UX spec, Section 5): a short fade-in of a dialog or message
      // that the user's action opened, the button spinner, the skeleton pulse and growing progress bars; nothing slides.
      // All of it is switched off when the system asks for reduced motion (styles.css).
      keyframes: {
        enter: { from: { opacity: '0' }, to: { opacity: '1' } },
        fade: { from: { opacity: '0' }, to: { opacity: '1' } },
      },
      animation: { enter: 'enter 160ms ease-out', fade: 'fade 140ms ease-out' },
      colors: Object.fromEntries(
        [
          'bg',
          'surface',
          'surface2',
          'border',
          'control-border',
          'text',
          'muted',
          'primary',
          'primary-solid',
          'on-primary',
          'focus',
          'info',
          'info-bg',
          'success',
          'success-bg',
          'warning',
          'warning-bg',
          'danger',
          'danger-bg',
          'plot-line',
          'plot-band',
        ].map((n) => [n, token(n)]),
      ),
      fontFamily: {
        display: ['"Space Grotesk"', 'system-ui', 'sans-serif'],
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: { control: '0.375rem', panel: '0.625rem', dialog: '0.75rem' },
      minHeight: { touch: '2.75rem' },
      minWidth: { touch: '2.75rem' },
    },
  },
  plugins: [
    // Touch screens: larger hit areas (Adaptive UI: at least 44 px).
    ({ addVariant }) => addVariant('pointer-coarse', '@media (pointer: coarse)'),
  ],
};
