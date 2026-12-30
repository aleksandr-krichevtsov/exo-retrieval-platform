import { useQuery, useQueryClient } from '@tanstack/react-query';
import { FileUp, ImagePlus, MessageSquarePlus, SendHorizontal, Settings2, Square, Trash2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { assistantApi, readImageFile, type PendingImageAttachment } from '@/api/assistant';
import { PageHeader } from '@/components/layout/page-header';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { MessageView } from '@/features/assistant/message-view';
import { SettingsDialog } from '@/features/assistant/settings-dialog';
import { UploadDialog } from '@/features/assistant/upload-dialog';
import { STAGES, useChat } from '@/features/assistant/use-chat';
import { ApiError } from '@/api/client';
import { useAuth } from '@/stores/auth';

const MAX_CHARS = 4000;
const EXAMPLES = [
  'How does nested sampling differ from a neural surrogate for atmospheric retrieval?',
  'What is the status of my latest retrieval job?',
  'Which of my results are outside the training distribution, and what does that mean?',
];

/**
 * Assistant (criterion "AI assistant"): a conversation with an assistant that answers from the knowledge base (methods papers,
 * platform documents, run logs) and from the user's own runs, with sources shown next to the answer. The page shows what the
 * assistant is doing (status line), keeps the history of conversations, and starts a new one on request.
 */
export function AssistantPage() {
  const client = useQueryClient();
  const staff = useAuth((s) => s.hasRole('curator', 'admin'));
  const sessions = useQuery({ queryKey: ['assistant', 'sessions'], queryFn: assistantApi.sessions });
  const refreshSessions = useCallback(
    () => void client.invalidateQueries({ queryKey: ['assistant', 'sessions'] }),
    [client],
  );
  const chat = useChat(refreshSessions);
  const [draft, setDraft] = useState('');
  const [attachment, setAttachment] = useState<PendingImageAttachment | null>(null);
  const [imageError, setImageError] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [uploadOpen, setUploadOpen] = useState(false);
  const end = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const imageInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: 'end' });
  }, [chat.messages]);

  const pickImage = async (file: File | undefined) => {
    setImageError(null);
    if (!file) return;
    try {
      const prepared = await readImageFile(file);
      setAttachment(prepared);
    } catch (e) {
      setImageError(e instanceof Error ? e.message : 'The image could not be attached.');
    } finally {
      if (imageInput.current) imageInput.current.value = '';
    }
  };
  const clearImage = () => {
    setAttachment(null);
    setImageError(null);
    if (imageInput.current) imageInput.current.value = '';
  };
  const submit = () => {
    const text = draft.trim();
    if (!text || chat.busy) return;
    const currentImage = attachment ?? undefined;
    setDraft('');
    setAttachment(null);
    setImageError(null);
    void chat.send(text, currentImage);
  };
  const newConversation = () => {
    chat.reset();
    setDraft('');
    clearImage();
    input.current?.focus();
  };
  const remove = async (id: string) => {
    try {
      await assistantApi.deleteSession(id);
      if (id === chat.sessionId) chat.reset();
      refreshSessions();
    } catch {
      /* the list is reloaded below and shows the conversation again */
      refreshSessions();
    }
  };

  const limited = chat.error instanceof ApiError && chat.error.status === 429;
  const list = sessions.data?.sessions ?? [];

  return (
    <>
      <PageHeader
        title="Assistant"
        crumbs="Assistant"
        description="Ask about methods of atmospheric retrieval and about your own runs. Answers show their sources."
        actions={
          <>
            {staff && (
              <Button variant="secondary" size="sm" onClick={() => setUploadOpen(true)}>
                <FileUp aria-hidden /> Add document
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => setSettingsOpen(true)}>
              <Settings2 aria-hidden /> Settings
            </Button>
            <Button size="sm" onClick={newConversation}>
              <MessageSquarePlus aria-hidden /> New conversation
            </Button>
          </>
        }
      />
      <div className="grid min-w-0 gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <Panel title="Conversations" className="h-fit max-lg:order-2">
          {list.length === 0 ? (
            <p className="p-4 text-sm text-muted">
              {sessions.isError ? 'The list could not be loaded.' : 'No conversations yet.'}
            </p>
          ) : (
            <ul className="flex flex-col p-1.5">
              {list.map((s) => (
                <li key={s.id} className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => void chat.open(s.id)}
                    aria-current={s.id === chat.sessionId ? 'true' : undefined}
                    className="min-h-9 min-w-0 flex-1 truncate rounded-control px-2.5 text-left text-sm hover:bg-surface2 aria-[current=true]:bg-surface2 aria-[current=true]:font-medium pointer-coarse:min-h-touch"
                  >
                    {s.title || 'New conversation'}
                  </button>
                  <Button
                    size="icon"
                    variant="ghost"
                    aria-label={`Delete the conversation: ${s.title || 'New conversation'}`}
                    onClick={() => void remove(s.id)}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel className="flex min-h-[28rem] flex-col max-lg:order-1">
          <div
            className="flex-1 overflow-y-auto p-3 sm:p-4"
            style={{ maxHeight: 'calc(100dvh - 22rem)', minHeight: '16rem' }}
          >
            {chat.messages.length === 0 ? (
              <div className="flex flex-col gap-3">
                <p className="text-muted">
                  The assistant answers from papers on retrieval methods, the documents of this platform and the logs of
                  experiments, and can read the status and results of your own runs. It does not run retrievals and does
                  not change anything.
                </p>
                <ul className="flex flex-col gap-2" aria-label="Example questions">
                  {EXAMPLES.map((q) => (
                    <li key={q}>
                      <Button
                        variant="secondary"
                        size="sm"
                        className="h-auto whitespace-normal py-2 text-left"
                        onClick={() => {
                          setDraft(q);
                          input.current?.focus();
                        }}
                      >
                        {q}
                      </Button>
                    </li>
                  ))}
                </ul>
              </div>
            ) : (
              <ol className="flex flex-col gap-3" aria-label="Conversation">
                {chat.messages.map((m) => (
                  <MessageView key={m.key} message={m} />
                ))}
              </ol>
            )}
            <div ref={end} />
          </div>

          <div className="border-t border-border p-3 sm:p-4">
            <p role="status" aria-live="polite" className="min-h-5 text-[0.8125rem] text-muted">
              {chat.stage ? (STAGES[chat.stage] ?? 'Working…') : ''}
            </p>
            {chat.error && (
              <Alert
                tone={limited ? 'warning' : 'danger'}
                title={limited ? 'Please wait a little' : 'The question was not answered'}
                live
                className="mb-2"
              >
                {chat.error.message}
                {chat.error instanceof ApiError && chat.error.retryAfter
                  ? ` Try again in ${chat.error.retryAfter} s.`
                  : ''}
                {chat.error instanceof ApiError && chat.error.correlationId
                  ? ` (reference ${chat.error.correlationId})`
                  : ''}
              </Alert>
            )}
            <form
              className="flex flex-col gap-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              {imageError && (
                <Alert tone="warning" title="Image not attached" live className="mb-1">
                  {imageError}
                </Alert>
              )}
              {attachment && (
                <div className="flex items-center gap-2.5 rounded-control border border-border bg-surface2 px-2.5 py-1.5 text-sm">
                  <img
                    src={attachment.previewUrl}
                    alt={attachment.filename}
                    className="h-11 w-11 shrink-0 rounded object-cover"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-text">{attachment.filename}</p>
                    <p className="text-[0.75rem] text-muted">
                      {Math.max(1, Math.round(attachment.bytes / 1024))} kB · sent with this message only, not stored
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label="Remove attached image"
                    disabled={chat.busy}
                    onClick={clearImage}
                  >
                    <X aria-hidden />
                  </Button>
                </div>
              )}
              <div className="flex items-end gap-2">
                <input
                  ref={imageInput}
                  id="assistant-image-upload"
                  type="file"
                  accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                  tabIndex={-1}
                  aria-label="Attach image (PNG or JPEG, up to 2 MB)"
                  className="sr-only"
                  onChange={(e) => void pickImage(e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="icon"
                  aria-label="Attach image"
                  title="Attach a PNG or JPEG spectrum plot or result screenshot (up to 2 MB)"
                  disabled={chat.busy}
                  onClick={() => imageInput.current?.click()}
                >
                  <ImagePlus aria-hidden />
                </Button>
                <div className="min-w-0 flex-1">
                  <label htmlFor="assistant-question" className="sr-only">
                    Your question
                  </label>
                  <textarea
                    id="assistant-question"
                    ref={input}
                    value={draft}
                    maxLength={MAX_CHARS}
                    rows={2}
                    placeholder="Ask a question… (Enter sends, Shift+Enter starts a new line)"
                    className="block w-full resize-y rounded-control border border-control-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        submit();
                      }
                    }}
                  />
                </div>
                {chat.busy ? (
                  <Button type="button" variant="secondary" onClick={chat.stop}>
                    <Square aria-hidden /> Stop
                  </Button>
                ) : (
                  <Button type="submit" disabled={!draft.trim()}>
                    <SendHorizontal aria-hidden /> Send
                  </Button>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 text-[0.75rem] text-muted">
                <span>Optional PNG/JPEG up to 2 MB (not stored)</span>
                <span aria-hidden>
                  {draft.length} / {MAX_CHARS}
                </span>
              </div>
            </form>
            <p className="mt-2 text-[0.75rem] text-muted">
              The assistant can be wrong: check important numbers in the sources or figure shown. Attached images are
              sent to Gemini for that turn only and are not stored. Do not enter passwords or personal data.
            </p>
          </div>
        </Panel>
      </div>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} onDeleted={chat.reset} />
      {staff && <UploadDialog open={uploadOpen} onOpenChange={setUploadOpen} />}
    </>
  );
}
