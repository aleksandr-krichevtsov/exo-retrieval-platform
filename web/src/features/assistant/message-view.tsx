import { Image as ImageIcon, ThumbsDown, ThumbsUp } from 'lucide-react';
import { useState } from 'react';
import { assistantApi } from '@/api/assistant';
import { Chip } from '@/components/ui/chip';
import { RichText } from './rich-text';
import type { UiMessage } from './use-chat';

const DEGRADED: Record<string, string> = {
  llm_not_configured:
    'No language model is connected: this is a list of passages from the knowledge base, not written text.',
  llm_unavailable:
    'The language model is not answering now: this is a list of passages from the knowledge base, not written text.',
};
const REFUSED: Record<string, string> = {
  no_evidence: 'Nothing in the knowledge base answers this.',
  out_of_scope: 'This is outside the topics of the assistant.',
  blocked_injection: 'The message was blocked: it tried to change the rules of the assistant.',
  blocked_toxic: 'The message was not answered: it contains abusive language.',
  blocked_canary: 'The answer was replaced: it contained internal instructions.',
  model_blocked: 'The language model refused to answer.',
};

/** Rating of one answer (thumbs up / down); the choice is kept on the page until the conversation is closed. */
function Rating({ messageId }: { messageId: number }) {
  const [rated, setRated] = useState<1 | -1 | null>(null);
  const [failed, setFailed] = useState(false);
  const rate = async (rating: 1 | -1) => {
    setFailed(false);
    try {
      await assistantApi.feedback(messageId, rating);
      setRated(rating);
    } catch {
      setFailed(true);
    }
  };
  const button = (rating: 1 | -1, label: string, Icon: typeof ThumbsUp) => (
    <button
      type="button"
      onClick={() => void rate(rating)}
      aria-pressed={rated === rating}
      aria-label={label}
      className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-control border border-transparent text-muted hover:bg-surface2 aria-pressed:border-control-border aria-pressed:text-primary pointer-coarse:min-h-touch pointer-coarse:min-w-touch"
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
  return (
    <div className="flex items-center gap-1" role="group" aria-label="Rate this answer">
      {button(1, 'This answer helped', ThumbsUp)}
      {button(-1, 'This answer did not help', ThumbsDown)}
      {rated && <span className="text-[0.8125rem] text-muted">Thank you.</span>}
      {failed && <span className="text-[0.8125rem] text-danger">The rating was not saved.</span>}
    </div>
  );
}

/** One message of the conversation: the question of the user, or the answer with its sources, tools and notes. */
export function MessageView({ message }: { message: UiMessage }) {
  if (message.role === 'user') {
    const img = message.meta.image;
    return (
      <li className="flex justify-end">
        <div className="flex max-w-[min(42rem,92%)] flex-col gap-2 rounded-panel bg-primary-solid px-3.5 py-2.5 text-on-primary [overflow-wrap:anywhere]">
          {message.imagePreviewUrl && img && (
            <figure className="flex items-center gap-2.5 rounded-control bg-black/15 p-1.5">
              <img
                src={message.imagePreviewUrl}
                alt={img.filename}
                className="h-14 w-14 shrink-0 rounded object-cover"
              />
              <figcaption className="min-w-0 text-[0.75rem] leading-snug opacity-90">
                <span className="block truncate font-medium">{img.filename}</span>
                <span>{Math.max(1, Math.round(img.bytes / 1024))} kB · sent for this turn only</span>
              </figcaption>
            </figure>
          )}
          {!message.imagePreviewUrl && img && (
            <p className="inline-flex items-center gap-1.5 rounded-control bg-black/15 px-2 py-1 text-[0.75rem] opacity-90">
              <ImageIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">
                Attached image: {img.filename}
                {img.width > 0 && img.height > 0 ? ` (${img.width}×${img.height}, ` : ' ('}
                {Math.max(1, Math.round(img.bytes / 1024))} kB — not stored)
              </span>
            </p>
          )}
          <p className="whitespace-pre-wrap">{message.text}</p>
        </div>
      </li>
    );
  }
  const meta = message.meta;
  const sources = meta.sources ?? [];
  const tools = meta.tools ?? [];
  const refused = meta.outcome ? REFUSED[meta.outcome] : undefined;
  return (
    <li className="flex">
      <article
        className="max-w-[min(46rem,100%)] min-w-0 rounded-panel border border-border bg-surface px-3.5 py-3"
        aria-label="Answer of the assistant"
        aria-busy={message.pending}
      >
        {message.text ? (
          <RichText text={message.text} sources={sources} tools={tools} hasImage={Boolean(meta.image)} />
        ) : (
          <p className="text-muted">…</p>
        )}
        {!message.pending && (
          <div className="mt-3 flex flex-col gap-2.5">
            {(meta.degraded || refused || (meta.warnings?.length ?? 0) > 0) && (
              <ul className="flex flex-wrap gap-1.5">
                {meta.degraded && (
                  <li>
                    <Chip tone="warning">{DEGRADED[meta.degraded] ?? 'Answered without a language model'}</Chip>
                  </li>
                )}
                {refused && (
                  <li>
                    <Chip tone="info">{refused}</Chip>
                  </li>
                )}
                {meta.warnings?.map((w) => (
                  <li key={w}>
                    <Chip tone="warning">{w}</Chip>
                  </li>
                ))}
              </ul>
            )}
            {meta.image && (
              <p className="text-[0.8125rem] text-muted">
                <span className="font-medium text-text">Attached image [I1]: </span>
                {meta.image.filename}
                {meta.image.width > 0 && meta.image.height > 0 ? ` (${meta.image.width}×${meta.image.height}, ` : ' ('}
                {Math.max(1, Math.round(meta.image.bytes / 1024))} kB — not stored)
              </p>
            )}
            {tools.length > 0 && (
              <p className="text-[0.8125rem] text-muted">
                <span className="font-medium text-text">Platform data used: </span>
                {tools.map((t, i) => `[T${i + 1}] ${t.name}`).join(', ')}
              </p>
            )}
            {sources.length > 0 && (
              <details className="text-[0.8125rem]">
                <summary className="cursor-pointer font-medium">Sources ({sources.length})</summary>
                <ol className="mt-1.5 flex flex-col gap-1 text-muted">
                  {sources.map((s) => (
                    <li key={s.label}>
                      <span className="font-medium text-text">[{s.label}]</span> {s.title}
                      {s.section ? `, ${s.section}` : ''}
                      {s.page ? `, p. ${s.page}` : ''} — licence: {s.licence}
                    </li>
                  ))}
                </ol>
              </details>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[0.75rem] text-muted">
              {meta.messageId ? <Rating messageId={meta.messageId} /> : <span />}
              <span>
                {meta.model ? `Model: ${meta.model}` : 'No model used'}
                {meta.fallbackFrom ? ` (fallback after ${meta.fallbackFrom})` : ''}
                {meta.cached ? ' · from the cache' : ''}
              </span>
            </div>
          </div>
        )}
      </article>
    </li>
  );
}
