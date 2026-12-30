import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trash2 } from 'lucide-react';
import { useState } from 'react';
import { assistantApi, type AssistantSettings } from '@/api/assistant';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/field';
import { useToasts } from '@/stores/toast';

const OPTIONS = {
  formality: [
    ['', 'Default'],
    ['formal', 'Formal'],
    ['neutral', 'Neutral'],
    ['casual', 'Casual'],
  ],
  length: [
    ['', 'Default'],
    ['short', 'Short'],
    ['medium', 'Medium'],
    ['detailed', 'Detailed'],
  ],
  level: [
    ['', 'Default'],
    ['beginner', 'Beginner'],
    ['intermediate', 'Intermediate'],
    ['expert', 'Expert'],
  ],
} as const;
const LABELS = { formality: 'Tone', length: 'Length of answers', level: 'My level' } as const;

/** Style of the answers and the short notes the assistant keeps about the user (personalisation); also "delete my data". */
export function SettingsDialog({
  open,
  onOpenChange,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  onDeleted: () => void;
}) {
  const client = useQueryClient();
  const toast = useToasts((s) => s.push);
  const [note, setNote] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const profile = useQuery({ queryKey: ['assistant', 'profile'], queryFn: assistantApi.profile, enabled: open });
  const update = useMutation({
    mutationFn: assistantApi.updateProfile,
    onSuccess: (p) => client.setQueryData(['assistant', 'profile'], p),
    onError: (e: Error) => toast({ kind: 'error', title: 'The setting was not saved', detail: e.message }),
  });
  const erase = useMutation({
    mutationFn: assistantApi.deleteMyData,
    onSuccess: () => {
      client.removeQueries({ queryKey: ['assistant'] });
      toast({ kind: 'success', title: 'Your conversations, notes and settings were deleted' });
      setConfirmDelete(false);
      onOpenChange(false);
      onDeleted();
    },
    onError: (e: Error) => toast({ kind: 'error', title: 'Nothing was deleted', detail: e.message }),
  });
  const settings = profile.data?.settings ?? {};
  const facts = profile.data?.facts ?? [];

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title="Assistant settings"
      description="How the assistant writes to you, and what it keeps about you. Only you can see this. To write an answer, your question, any attached image (for that turn only, never stored) and the job data it needs are sent to Google's Gemini API."
      footer={
        <Button variant="secondary" onClick={() => onOpenChange(false)}>
          Close
        </Button>
      }
    >
      {profile.isError && (
        <Alert tone="danger" title="The settings could not be loaded" live>
          {profile.error.message}
        </Alert>
      )}
      {(Object.keys(OPTIONS) as (keyof typeof OPTIONS)[]).map((key) => (
        <Field key={key} label={LABELS[key]}>
          {({ id }) => (
            <Select
              id={id}
              value={settings[key] ?? ''}
              disabled={!profile.data || update.isPending}
              onChange={(e) => update.mutate({ settings: { [key]: e.target.value } as AssistantSettings })}
            >
              {OPTIONS[key].map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ))}

      <form
        className="flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          update.mutate({ addNote: note.trim() }, { onSuccess: () => setNote('') });
        }}
      >
        <Field
          label="Notes for the assistant"
          help="For example: I work with transit spectra of hot Jupiters. At most 200 characters, 20 notes."
        >
          {({ id, describedBy }) => (
            <div className="flex gap-2">
              <Input
                id={id}
                aria-describedby={describedBy}
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
              />
              <Button type="submit" variant="secondary" disabled={!note.trim() || update.isPending}>
                Add
              </Button>
            </div>
          )}
        </Field>
        {facts.length > 0 && (
          <ul className="flex flex-col gap-1.5" aria-label="Saved notes">
            {facts.map((f, i) => (
              <li
                key={`${i}-${f}`}
                className="flex items-center justify-between gap-2 rounded-control bg-surface2 px-3 py-1.5 text-sm"
              >
                <span className="[overflow-wrap:anywhere]">{f}</span>
                <Button
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove the note: ${f}`}
                  onClick={() => update.mutate({ removeNote: i })}
                >
                  <Trash2 aria-hidden />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </form>

      <div className="border-t border-border pt-3">
        {!confirmDelete ? (
          <Button variant="danger" onClick={() => setConfirmDelete(true)}>
            Delete all my assistant data
          </Button>
        ) : (
          <Alert tone="danger" title="Delete conversations, notes and settings?" live>
            <p>This cannot be undone. Your results on the platform are not affected.</p>
            <div className="mt-2.5 flex gap-2">
              <Button variant="danger" size="sm" loading={erase.isPending} onClick={() => erase.mutate()}>
                Delete
              </Button>
              <Button variant="secondary" size="sm" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
            </div>
          </Alert>
        )}
      </div>
    </Dialog>
  );
}
