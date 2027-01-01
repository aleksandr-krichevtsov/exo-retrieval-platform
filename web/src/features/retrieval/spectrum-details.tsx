import { useState } from 'react';
import type { SpectrumDetails } from '@/api/types';
import { Field, Input } from '@/components/ui/field';
import { detailsErrors } from './details';

/**
 * Where the spectrum comes from and how it was made (BA US-5.1): these go into the provenance record of every result,
 * so the first two are required. The target is optional; curators can search by it (US-5.2).
 */
export function SpectrumDetailsFields({
  value,
  onChange,
  disabled,
  many = false,
}: {
  value: SpectrumDetails;
  onChange: (v: SpectrumDetails) => void;
  disabled?: boolean;
  /** A batch: the same details are stored with every file. */
  many?: boolean;
}) {
  const [touched, setTouched] = useState<Partial<Record<keyof SpectrumDetails, boolean>>>({});
  const errors = detailsErrors(value);
  const field = (name: keyof SpectrumDetails, label: string, help: string) => (
    <Field
      label={label}
      help={help}
      error={touched[name] || (value[name] ?? '').length > 100 ? errors[name] : undefined}
    >
      {({ id, describedBy, invalid }) => (
        <Input
          id={id}
          value={value[name] ?? ''}
          disabled={disabled}
          aria-describedby={describedBy}
          aria-invalid={invalid}
          onChange={(e) => onChange({ ...value, [name]: e.target.value })}
          onBlur={() => setTouched((t) => ({ ...t, [name]: true }))}
        />
      )}
    </Field>
  );
  return (
    <>
      {field(
        'source',
        'Source',
        `Where the ${many ? 'spectra come' : 'spectrum comes'} from: telescope and instrument, archive or simulation.`,
      )}
      {field(
        'reductionPipeline',
        'Reduction pipeline',
        `How the ${many ? 'spectra were' : 'spectrum was'} made from the observation; for a simulation, the model used.`,
      )}
      {field(
        'targetName',
        'Target (optional)',
        many ? 'Planet name, if all files show the same planet.' : 'Planet name, for example WASP-39 b.',
      )}
      <p className="text-[0.8125rem] text-muted">
        These details are shown with the result, also on its public page. Do not enter names of people.
      </p>
    </>
  );
}
