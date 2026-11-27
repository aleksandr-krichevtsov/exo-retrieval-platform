import { Database, Inbox, RotateCcw } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '@/components/layout/logo';
import { PageHeader } from '@/components/layout/page-header';
import { ThemeSwitch } from '@/components/layout/theme-switch';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Chip, JobStatusChip, ReliabilityChip, VisibilityChip } from '@/components/ui/chip';
import { Dialog } from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { FileDropzone } from '@/components/ui/file-dropzone';
import { Field, Input, Select } from '@/components/ui/field';
import { IntervalBar } from '@/components/ui/interval-bar';
import { Pagination } from '@/components/ui/pagination';
import { Panel } from '@/components/ui/panel';
import { Skeleton } from '@/components/ui/skeleton';
import { SpectrumPlot } from '@/components/ui/spectrum-plot';
import { Stepper } from '@/components/ui/stepper';
import { Table, Td, Th } from '@/components/ui/table';
import { Tabs } from '@/components/ui/tabs';
import { Tooltip } from '@/components/ui/tooltip';
import { useDevice } from '@/lib/use-device';
import { useTheme } from '@/stores/theme';

// Same pairs and thresholds as the contrast table of the UX specification (docs/ux/ux-specification.pdf). Thresholds: WCAG 1.4.3 and 1.4.11.
const PAIRS: [string, string, number, string][] = [
  ['text', 'bg', 4.5, 'Body text on page background'],
  ['text', 'surface', 4.5, 'Body text on panels'],
  ['text', 'surface2', 4.5, 'Text on table header and hover row'],
  ['muted', 'bg', 4.5, 'Secondary text on page background'],
  ['muted', 'surface', 4.5, 'Secondary text on panels'],
  ['primary', 'bg', 4.5, 'Links and active navigation'],
  ['primary', 'surface', 4.5, 'Links on panels'],
  ['on-primary', 'primary-solid', 4.5, 'Label of the primary button'],
  ['info', 'info-bg', 4.5, 'Info message and chip'],
  ['success', 'success-bg', 4.5, 'Success message and chip'],
  ['warning', 'warning-bg', 4.5, 'Warning message and flag'],
  ['danger', 'danger-bg', 4.5, 'Error message and chip'],
  ['danger', 'surface', 4.5, 'Field error text'],
  ['control-border', 'surface', 3, 'Border of inputs and checkboxes'],
  ['focus', 'bg', 3, 'Focus ring'],
  ['plot-line', 'surface', 3, 'Plot line and points'],
];

const BREAKPOINTS: [string, string, string][] = [
  [
    'below 22em (352 px)',
    'Watches, the narrowest phones (320 px)',
    'Logo mark only; bottom tab bar with icons only; buttons may wrap; the theme switch is in the user menu; the text size choice is not applied.',
  ],
  [
    'below 40em (640 px)',
    'Phones in portrait',
    'One column; filters one under another; dialogs open as a sheet from the bottom edge.',
  ],
  [
    'below 48em (768 px)',
    'Phones, small tablets',
    'Lists of cards instead of tables (results, batches, registry, parameters).',
  ],
  [
    'below 64em (1024 px)',
    'Phones in landscape, tablets in portrait',
    'Top bar with the user menu and a bottom tab bar; the result page in tabs (Parameters, Spectrum, Provenance).',
  ],
  [
    '64em and wider (1024 px)',
    'Tablets in landscape, laptops',
    'Sidebar navigation; forms with a side column; result panels one under another.',
  ],
  ['80em and wider (1280 px)', 'Desktops', 'Registry filters in one row.'],
  [
    '90em and wider (1440 px)',
    'Wide desktops',
    'Result page in two columns: parameters and spectrum, reliability and provenance.',
  ],
  ['160em and wider (2560 px)', 'QHD monitors', 'Base text 112.5 %; content up to 130rem wide.'],
  ['210em and wider (3360 px)', '4K (3840 px), ultrawide (3440 px)', 'Base text 125 %; content up to 130rem wide.'],
  [
    'two screen segments',
    'Foldable, opened flat',
    'Phone navigation instead of the sidebar; result page in two columns, one per segment, with a gap over the fold.',
  ],
];

// Example values for the plot and the file states; not data of the platform.
const EXAMPLE_POINTS = [0.6, 0.9, 1.3, 1.8, 2.5, 3.4, 4.6, 6.2].map((w, i) => ({
  wavelengthUm: w,
  depth: 0.0142 + 0.0003 * Math.sin(i),
  depthErr: 0.00004,
}));
const EXAMPLE_FILE = new File(['wavelength_um,depth,depth_err'], 'example.csv', { type: 'text/csv' });

const rgb = (token: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${token}`).trim().split(/\s+/).map(Number);
const lin = (c: number) => {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
};
const lum = ([r, g, b]: number[]) => 0.2126 * lin(r ?? 0) + 0.7152 * lin(g ?? 0) + 0.0722 * lin(b ?? 0);
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(rgb(a)), lum(rgb(b))].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel title={title}>
      <div className="flex flex-col gap-4 p-4 sm:p-5">{children}</div>
    </Panel>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide text-muted">{label}</p>
      <div className="flex flex-wrap items-center gap-3">{children}</div>
    </div>
  );
}

/**
 * Living design system (Adaptive UI and UX spec, component library): the real components of the application in
 * their states, the colour tokens with their contrast computed from the current theme, and the breakpoints. Public,
 * so reviewers can open it without an account; it shows no user data.
 */
export function DesignSystemPage() {
  const theme = useTheme((s) => s.theme);
  const device = useDevice();
  const [contrast, setContrast] = useState<number[]>([]);
  const [dialog, setDialog] = useState(false);
  const [checked, setChecked] = useState(true);
  const [page, setPage] = useState(3);
  // Recompute after the theme attribute changed and the new variables apply.
  useEffect(() => {
    setContrast(PAIRS.map(([f, b]) => ratio(f, b)));
  }, [theme]);

  return (
    <div className="min-h-dvh">
      <header className="flex items-center justify-between gap-3 safe-px border-b border-border bg-surface py-2 pt-[max(0.5rem,env(safe-area-inset-top))]">
        <Link to="/" className="text-text no-underline" aria-label="Exo Retrieval, start page">
          <Logo />
        </Link>
        <ThemeSwitch compact />
      </header>
      <main
        id="main"
        className="mx-auto flex w-full max-w-[90rem] min-w-0 flex-col gap-5 py-6 safe-px lg:px-9 min-[160em]:max-w-[130rem]"
      >
        <PageHeader
          title="Design system"
          description={
            <>
              Components, states, colour tokens and breakpoints of the web interface, rendered by the application
              itself. Theme now: {theme === 'dark' ? 'Space (dark)' : 'Science (light)'}; this screen: {device.device},{' '}
              {device.orientation}, {device.pointer === 'coarse' ? 'touch' : 'mouse'}, {device.dpr}×.
            </>
          }
        />

        <Section title="Colour tokens and contrast">
          <p className="text-sm text-muted">
            Ratios are computed in the browser from the tokens of the current theme (WCAG 2.2: text at least 4.5:1,
            borders, focus ring and plot marks at least 3:1). Switch the theme to check the other one.
          </p>
          <Table>
            <caption className="sr-only">Contrast of the token pairs in the current theme</caption>
            <thead>
              <tr>
                <Th>Sample</Th>
                <Th>Foreground / background</Th>
                <Th>Used for</Th>
                <Th className="text-right">Ratio</Th>
                <Th>Minimum</Th>
              </tr>
            </thead>
            <tbody>
              {PAIRS.map(([f, b, min, use], i) => (
                <tr key={`${f}-${b}`}>
                  <Td>
                    {min >= 4.5 ? (
                      <span
                        className="inline-grid h-8 w-12 place-items-center rounded-control border border-border font-semibold"
                        style={{ color: `rgb(var(--${f}))`, background: `rgb(var(--${b}))` }}
                        aria-hidden
                      >
                        Aa
                      </span>
                    ) : (
                      // Non-text pair (border, focus ring, plot mark): shown as a line, not as text.
                      <span
                        className="inline-grid h-8 w-12 place-items-center rounded-control border border-border"
                        style={{ background: `rgb(var(--${b}))` }}
                        aria-hidden
                      >
                        <span className="block h-0.5 w-8" style={{ background: `rgb(var(--${f}))` }} />
                      </span>
                    )}
                  </Td>
                  <Td className="font-mono text-xs">
                    {f} / {b}
                  </Td>
                  <Td>{use}</Td>
                  <Td className="num text-right">{contrast[i] ? `${contrast[i].toFixed(2)}:1` : ''}</Td>
                  <Td>
                    {contrast[i] !== undefined &&
                      (contrast[i] >= min ? (
                        <Chip tone="success">{min}:1, passes</Chip>
                      ) : (
                        <Chip tone="danger">{min}:1, fails</Chip>
                      ))}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>

        <Section title="Typography">
          <p className="font-display text-2xl font-semibold">Space Grotesk: headings</p>
          <p>IBM Plex Sans: body text, 15 px at standard size, line height 1.5.</p>
          <p className="num">IBM Plex Mono: numbers 0.0123 ± 0.0045, tabular and with a slashed zero.</p>
          <p className="text-sm text-muted">
            All sizes are in rem, so they follow the browser text size, browser zoom and the Display settings.
          </p>
        </Section>

        <Section title="Buttons: variants and states">
          <Row label="Variants">
            <Button>Primary</Button>
            <Button variant="secondary">Secondary</Button>
            <Button variant="ghost">Ghost</Button>
            <Button variant="danger">Danger</Button>
          </Row>
          <Row label="States">
            <Button disabled>Disabled</Button>
            <Button loading>Loading</Button>
            <Button variant="secondary" size="sm">
              <RotateCcw aria-hidden /> Small
            </Button>
            <Button variant="ghost" size="icon" aria-label="Icon button example">
              <Database aria-hidden />
            </Button>
          </Row>
          <p className="text-sm text-muted">
            Hover and keyboard focus: point at a button or move to it with Tab. On touch screens every button and link
            is at least 44 × 44 px.
          </p>
        </Section>

        <Section title="Form controls">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Default" help="Help text under the field.">
              {({ id, describedBy }) => <Input id={id} aria-describedby={describedBy} placeholder="Placeholder" />}
            </Field>
            <Field label="With an error" error="Enter a number greater than 0.">
              {({ id, describedBy, invalid }) => (
                <Input id={id} aria-describedby={describedBy} aria-invalid={invalid} defaultValue="-1" />
              )}
            </Field>
            <Field label="Disabled">
              {({ id }) => (
                <Select id={id} disabled defaultValue="a">
                  <option value="a">Not available</option>
                </Select>
              )}
            </Field>
          </div>
          <Row label="Checkbox">
            <Checkbox checked={checked} onChange={() => setChecked((c) => !c)} label="Example checkbox" />
            <Checkbox checked={false} indeterminate onChange={() => {}} label="Example checkbox, some selected" />
          </Row>
        </Section>

        <Section title="Status and messages">
          <Row label="Chips">
            <ReliabilityChip inDistribution />
            <ReliabilityChip inDistribution={false} />
            <VisibilityChip visibility="private" />
            <VisibilityChip visibility="shared" />
            <VisibilityChip visibility="public" />
            <JobStatusChip status="queued" />
            <JobStatusChip status="running" />
            <JobStatusChip status="succeeded" />
            <JobStatusChip status="failed" />
          </Row>
          <div className="grid gap-3 md:grid-cols-2">
            <Alert tone="info" title="Info">
              Neutral information.
            </Alert>
            <Alert tone="success" title="Success">
              The action is done.
            </Alert>
            <Alert tone="warning" title="Warning">
              Check before you go on.
            </Alert>
            <Alert tone="danger" title="Error">
              What went wrong and what to do.
            </Alert>
          </div>
        </Section>

        <Section title="Navigation and progress">
          <Tabs
            label="Example tabs"
            items={[
              { value: 'a', label: 'Parameters', content: <p className="text-sm">First tab.</p> },
              { value: 'b', label: 'Spectrum', content: <p className="text-sm">Second tab.</p> },
              { value: 'c', label: 'Provenance', content: <p className="text-sm">Third tab.</p> },
            ]}
          />
          <Pagination page={page} pages={8} onPage={setPage} label="Example pagination" />
          <Stepper
            steps={[
              { label: 'Uploaded', state: 'done' },
              { label: 'Checked', state: 'done' },
              { label: 'Retrieval', state: 'current' },
              { label: 'Result', state: 'upcoming' },
            ]}
          />
        </Section>

        <Section title="Data display">
          <Row label="Credible interval (example values)">
            <div className="w-full max-w-md">
              <IntervalBar
                value={{ parameterId: 0, median: 0.5, ci68Low: 0.4, ci68High: 0.62, ci95Low: 0.3, ci95High: 0.75 }}
                domain={[0, 1]}
              />
            </div>
          </Row>
          <Row label="Tooltip">
            <Tooltip content="Example tooltip text">
              <Button variant="secondary" size="sm">
                Point here or focus
              </Button>
            </Tooltip>
          </Row>
          <Row label="Loading">
            <div className="flex w-full max-w-md flex-col gap-2">
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-4 w-1/2" />
            </div>
          </Row>
          <EmptyState icon={<Inbox aria-hidden />} title="Empty state" action={<Button size="sm">Next step</Button>}>
            Why the list is empty and what to do next.
          </EmptyState>
          <Row label="Dialog">
            <Button variant="secondary" onClick={() => setDialog(true)}>
              Open a dialog
            </Button>
          </Row>
          <Dialog
            open={dialog}
            onOpenChange={setDialog}
            title="Example dialog"
            description="On phones it opens as a sheet from the bottom edge; from 40em it is centred."
            footer={
              <>
                <Button variant="secondary" onClick={() => setDialog(false)}>
                  Cancel
                </Button>
                <Button onClick={() => setDialog(false)}>Confirm</Button>
              </>
            }
          />
        </Section>

        <Section title="File upload and plot">
          <p className="text-sm text-muted">
            File dropzone in its three states; the drag-over state appears while a file is dragged over it. Choosing a
            file here does nothing. The plot shows example values; its numbers are also in a table for screen readers.
          </p>
          <div className="grid gap-4 lg:grid-cols-3">
            <FileDropzone file={null} label="Example: no file yet" onFiles={() => {}} />
            <FileDropzone
              file={EXAMPLE_FILE}
              okText="The file passed the check."
              label="Example: file accepted"
              onFiles={() => {}}
            />
            <FileDropzone
              file={EXAMPLE_FILE}
              error="Column depth_err is missing."
              label="Example: file with an error"
              onFiles={() => {}}
            />
          </div>
          <SpectrumPlot points={EXAMPLE_POINTS} caption="Example spectrum" />
        </Section>

        <Section title="Breakpoints and layouts">
          <Table>
            <caption className="sr-only">Breakpoints of the layout</caption>
            <thead>
              <tr>
                <Th>Width</Th>
                <Th>Devices</Th>
                <Th>What changes</Th>
              </tr>
            </thead>
            <tbody>
              {BREAKPOINTS.map(([w, d, c]) => (
                <tr key={w}>
                  <Td className="whitespace-nowrap">{w}</Td>
                  <Td>{d}</Td>
                  <Td>{c}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Section>
      </main>
    </div>
  );
}
