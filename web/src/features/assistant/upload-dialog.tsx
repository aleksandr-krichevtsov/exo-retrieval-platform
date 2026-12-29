import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { assistantApi } from '@/api/assistant';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';

const MAX_BYTES = 2_000_000;
const OTHER_LICENCE = '__other__';
const OPEN_LICENCES = ['CC BY 4.0', 'CC BY 3.0', 'CC0 1.0', 'MIT', 'Apache-2.0', 'Own work (MIT)'] as const;

/** Curators add a document (PDF, Markdown or text) to the knowledge base. The licence is required: only openly licensed texts. */
export function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const client = useQueryClient();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [licenceChoice, setLicenceChoice] = useState('');
  const [customLicence, setCustomLicence] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const knowledge = useQuery({ queryKey: ['assistant', 'knowledge'], queryFn: assistantApi.knowledge, enabled: open });
  const effectiveLicence = (licenceChoice === OTHER_LICENCE ? customLicence : licenceChoice).trim();
  const upload = useMutation({
    mutationFn: () => assistantApi.uploadDocument(file as File, title.trim(), effectiveLicence),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['assistant', 'knowledge'] });
      setFile(null);
      setTitle('');
      setLicenceChoice('');
      setCustomLicence('');
      if (fileInput.current) fileInput.current.value = '';
    },
  });

  const choose = (f: File | undefined) => {
    setProblem(null);
    upload.reset();
    if (!f) return setFile(null);
    if (!/\.(pdf|md|txt)$/i.test(f.name)) return setProblem('Choose a PDF, Markdown (.md) or text (.txt) file.');
    if (f.size > MAX_BYTES) return setProblem('The file is larger than 2 MB.');
    setFile(f);
    if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
  };
  const ready = !!file && title.trim().length >= 3 && effectiveLicence.length >= 2 && !upload.isPending;

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Add a document to the knowledge base"
      description="Only texts you may use under their licence, for example CC BY papers. The licence is shown next to every answer that uses the document."
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Close
          </Button>
          <Button disabled={!ready} loading={upload.isPending} onClick={() => upload.mutate()}>
            Add document
          </Button>
        </>
      }
    >
      <Field label="File (PDF, .md or .txt, up to 2 MB)" error={problem ?? undefined}>
        {({ id, describedBy, invalid }) => (
          <div
            className={`flex flex-wrap items-center gap-3 rounded-control border bg-bg px-3 py-2 ${invalid ? 'border-2 border-danger' : 'border-control-border'}`}
          >
            <input
              ref={fileInput}
              id={id}
              type="file"
              accept=".pdf,.md,.txt"
              tabIndex={-1}
              aria-describedby={describedBy}
              aria-invalid={invalid}
              className="sr-only"
              onChange={(e) => choose(e.target.files?.[0])}
            />
            <Button type="button" variant="secondary" size="sm" onClick={() => fileInput.current?.click()}>
              <FileUp aria-hidden /> {file ? 'Change file' : 'Choose file'}
            </Button>
            <span className="min-w-0 flex-1 truncate text-sm text-muted">
              {file ? `${file.name} (${Math.max(1, Math.round(file.size / 1024))} kB)` : 'No file selected'}
            </span>
          </div>
        )}
      </Field>
      <Field label="Title">
        {({ id }) => <Input id={id} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <Field label="Licence" help="Choose the publisher's open licence, or specify another open licence.">
        {({ id, describedBy }) => (
          <Select
            id={id}
            aria-describedby={describedBy}
            value={licenceChoice}
            onChange={(e) => setLicenceChoice(e.target.value)}
          >
            <option value="">Select a licence…</option>
            {OPEN_LICENCES.map((lic) => (
              <option key={lic} value={lic}>
                {lic}
              </option>
            ))}
            <option value={OTHER_LICENCE}>Other open licence…</option>
          </Select>
        )}
      </Field>
      {licenceChoice === OTHER_LICENCE && (
        <Field label="Specify licence">
          {({ id }) => (
            <Input
              id={id}
              placeholder="e.g. CC BY-SA 4.0"
              value={customLicence}
              maxLength={100}
              onChange={(e) => setCustomLicence(e.target.value)}
            />
          )}
        </Field>
      )}
      {upload.isError && (
        <Alert tone="danger" title="The document was not added" live>
          {upload.error.message}
        </Alert>
      )}
      {upload.isSuccess && (
        <Alert tone="success" title="Document added" live>
          It was split into {upload.data.chunks ?? '?'} passages and can be used in answers now.
        </Alert>
      )}
      {knowledge.data && (
        <p className="text-[0.8125rem] text-muted">
          The knowledge base holds {knowledge.data.stats.documents ?? knowledge.data.documents.length} documents
          {knowledge.data.stats.pages ? `, about ${knowledge.data.stats.pages} pages` : ''}.
        </p>
      )}
    </Dialog>
  );
}
