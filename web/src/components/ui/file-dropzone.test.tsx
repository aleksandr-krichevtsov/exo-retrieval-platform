import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { validateSpectrumFile } from '@/features/retrieval/validate-file';
import { FileDropzone } from './file-dropzone';

const csv = (name = 'planet_a.csv', body = 'wavelength_um,depth,depth_err\n1.0,0.01,0.0001\n') =>
  new File([body], name, { type: 'text/csv' });

describe('FileDropzone', () => {
  it('passes a file chosen with the button (keyboard and touch path)', async () => {
    const onFile = vi.fn();
    render(<FileDropzone file={null} onFiles={onFile} />);
    await userEvent.upload(screen.getByLabelText('Spectrum file'), csv());
    expect(onFile).toHaveBeenCalledWith([expect.objectContaining({ name: 'planet_a.csv' })]);
  });

  it('passes a dropped file', () => {
    const onFile = vi.fn();
    render(<FileDropzone file={null} onFiles={onFile} />);
    fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: { files: [csv()] } });
    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it('ignores a drop while disabled', () => {
    const onFile = vi.fn();
    render(<FileDropzone file={null} disabled onFiles={onFile} />);
    fireEvent.drop(screen.getByTestId('dropzone'), { dataTransfer: { files: [csv()] } });
    expect(onFile).not.toHaveBeenCalled();
  });

  it('shows the chosen file and the error as an alert', () => {
    render(<FileDropzone file={csv()} error="Row 3: depth must be between 0 and 1." onFiles={() => undefined} />);
    expect(screen.getByText('planet_a.csv')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Row 3: depth must be between 0 and 1.');
    // The error is linked to the file input, so a screen reader reads it with the field.
    expect(screen.getByLabelText('Spectrum file')).toHaveAccessibleDescription('Row 3: depth must be between 0 and 1.');
    expect(screen.getByRole('button', { name: 'Choose another file' })).toBeInTheDocument();
  });
});

describe('validateSpectrumFile', () => {
  it('accepts a CSV file', () => expect(validateSpectrumFile(csv())).toBeUndefined());
  it('rejects other file types', () => expect(validateSpectrumFile(csv('spectrum.xlsx'))).toMatch(/CSV file/));
  it('rejects an empty file', () => expect(validateSpectrumFile(csv('a.csv', ''))).toMatch(/empty/));
  it('rejects a file over 100 MB', () => {
    const oversized = csv('a.csv', 'x');
    Object.defineProperty(oversized, 'size', { value: 100 * 1024 * 1024 + 1 });
    expect(validateSpectrumFile(oversized)).toBe('Choose a CSV file of up to 100 MB.');
  });
});
