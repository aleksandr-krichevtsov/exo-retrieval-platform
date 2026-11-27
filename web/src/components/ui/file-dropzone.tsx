import { AlertTriangle, CheckCircle2, Upload, XCircle } from 'lucide-react';
import { useId, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Button } from './button';

interface Props {
  file: File | null;
  error?: string;
  /** Text shown under a file that passed the check. */
  okText?: string;
  disabled?: boolean;
  multiple?: boolean;
  label?: string;
  onFiles: (files: File[]) => void;
  /** Extra actions next to "Choose another file", e.g. "Download a sample file". */
  actions?: ReactNode;
}

/**
 * File dropzone (UX spec, component library: default, drag over, error). The normal file button makes it work with
 * the keyboard and on touch screens; the error text is linked to the file input.
 */
export function FileDropzone({
  file,
  error,
  okText,
  disabled,
  multiple,
  label = 'Spectrum file',
  onFiles,
  actions,
}: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const errId = useId();
  const drop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const files = [...e.dataTransfer.files];
    if (files.length && !disabled) onFiles(multiple ? files : files.slice(0, 1));
  };
  const choose = () => input.current?.click();
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={drop}
      className={cn(
        'flex flex-col items-center gap-2 rounded-panel border-[1.5px] border-dashed border-control-border bg-bg px-4 py-6 text-center',
        over && 'border-primary bg-surface2',
        error && 'border-solid border-danger',
      )}
      data-testid="dropzone"
    >
      {error ? (
        <XCircle className="size-6 text-danger" aria-hidden />
      ) : file ? (
        <CheckCircle2 className="size-6 text-success" aria-hidden />
      ) : (
        <Upload className="size-6 text-muted" aria-hidden />
      )}
      <p className="font-medium">
        {over ? (
          'Release to upload'
        ) : file ? (
          <>
            <span className="num break-all font-mono">{file.name}</span> · {(file.size / 1024).toFixed(1)} KB
          </>
        ) : (
          'Drop a CSV file here'
        )}
      </p>
      {error && (
        <p
          id={errId}
          role="alert"
          className="flex items-start gap-1.5 text-left text-[0.8125rem] font-medium text-danger"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </p>
      )}
      {!error && file && okText && <p className="text-[0.8125rem] text-success">{okText}</p>}
      <input
        ref={input}
        type="file"
        accept=".csv,text/csv"
        multiple={multiple}
        className="sr-only"
        aria-label={label}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? errId : undefined}
        disabled={disabled}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          if (files.length) onFiles(files);
          e.target.value = '';
        }}
      />
      {file || error ? (
        <div className="mt-1.5 flex flex-wrap justify-center gap-2">
          <Button type="button" variant="secondary" disabled={disabled} onClick={choose}>
            <Upload aria-hidden /> Choose another file
          </Button>
          {actions}
        </div>
      ) : (
        <p className="text-[0.8125rem] text-muted">
          or{' '}
          <button
            type="button"
            className="inline-flex min-h-touch items-center font-medium text-primary underline"
            disabled={disabled}
            onClick={choose}
          >
            choose a file
          </button>
        </p>
      )}
    </div>
  );
}
