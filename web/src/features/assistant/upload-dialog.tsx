import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { assistantApi } from '@/api/assistant';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/field';

const MAX_BYTES = 2_000_000;

/** Curators add a document (PDF, Markdown or text) to the knowledge base. The licence is required: only openly licensed texts. */
export function UploadDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (o: boolean) => void }) {
  const client = useQueryClient();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [licence, setLicence] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const knowledge = useQuery({ queryKey: ['assistant', 'knowledge'], queryFn: assistantApi.knowledge, enabled: open });
  const upload = useMutation({
    mutationFn: () => assistantApi.uploadDocument(file as File, title.trim(), licence.trim()),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ['assistant', 'knowledge'] });
      setFile(null);
      setTitle('');
      setLicence('');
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
  const ready = !!file && title.trim().length >= 3 && licence.trim().length >= 2 && !upload.isPending;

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
          <Input
            id={id}
            type="file"
            accept=".pdf,.md,.txt"
            aria-describedby={describedBy}
            aria-invalid={invalid}
            onChange={(e) => choose(e.target.files?.[0])}
          />
        )}
      </Field>
      <Field label="Title">
        {({ id }) => <Input id={id} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} />}
      </Field>
      <Field label="Licence" help="As stated by the publisher, for example CC BY 4.0.">
        {({ id, describedBy }) => (
          <Input
            id={id}
            aria-describedby={describedBy}
            value={licence}
            maxLength={100}
            onChange={(e) => setLicence(e.target.value)}
          />
        )}
      </Field>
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
