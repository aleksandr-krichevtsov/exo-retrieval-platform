import { useCallback, useRef, useState } from 'react';
import {
  assistantApi,
  streamChat,
  type AssistantAnswer,
  type AssistantMessage,
  type PendingImageAttachment,
} from '@/api/assistant';
import { ApiError } from '@/api/client';

/** A message as the page shows it. `pending` is an answer that is still being written. */
export interface UiMessage {
  key: string;
  role: 'user' | 'assistant';
  text: string;
  meta: Partial<AssistantAnswer>;
  pending?: boolean;
  /** In-memory data: URL preview of an image attached during this live browser session (never persisted). */
  imagePreviewUrl?: string;
}

/** What the assistant is doing, in words for the status line (the stages are those of the service: orchestrator.py). */
export const STAGES: Record<string, string> = {
  checking: 'Checking your question…',
  planning: 'Deciding which platform data are needed…',
  tools: 'Reading your runs from the platform…',
  searching: 'Searching the knowledge base…',
  generating: 'Writing the answer…',
};

const fromStored = (m: AssistantMessage): UiMessage => ({
  key: `m${m.id}`,
  role: m.role,
  text: m.content,
  meta: { ...m.meta, messageId: m.id },
});

let counter = 0;
const nextKey = () => `c${++counter}`;

/**
 * State of one conversation: the messages, the stage the assistant is in, and the error of the last question.
 * `send` writes the answer into the last message as the tokens arrive; `reset` is "New conversation".
 */
export function useChat(onSessionChange?: () => void) {
  const [sessionId, setSessionId] = useState<string | undefined>();
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [stage, setStage] = useState<string | null>(null);
  const [error, setError] = useState<ApiError | Error | null>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = stage !== null;

  const patchLast = (change: (m: UiMessage) => UiMessage) =>
    setMessages((all) => (all.length ? [...all.slice(0, -1), change(all[all.length - 1])] : all));

  const send = useCallback(
    async (text: string, attachment?: PendingImageAttachment) => {
      const question = text.trim();
      if (!question || stage !== null) return;
      setError(null);
      setStage('checking');
      const optimisticImage = attachment
        ? {
            mediaType: attachment.mediaType,
            bytes: attachment.bytes,
            width: 0,
            height: 0,
            filename: attachment.filename,
          }
        : undefined;
      setMessages((all) => [
        ...all,
        {
          key: nextKey(),
          role: 'user',
          text: question,
          meta: optimisticImage ? { image: optimisticImage } : {},
          imagePreviewUrl: attachment?.previewUrl,
        },
        { key: nextKey(), role: 'assistant', text: '', meta: {}, pending: true },
      ]);
      abort.current = new AbortController();
      let finished = false;
      try {
        const imagePayload = attachment
          ? { mediaType: attachment.mediaType, data: attachment.data, filename: attachment.filename }
          : undefined;
        await streamChat(
          question,
          sessionId,
          (event) => {
            if (event.type === 'status') {
              setStage(event.stage);
              if (event.sessionId) setSessionId(event.sessionId);
            } else if (event.type === 'token') {
              patchLast((m) => ({ ...m, text: m.text + event.text }));
            } else if (event.type === 'replace') {
              patchLast((m) => ({ ...m, text: event.text }));
            } else if (event.type === 'done') {
              finished = true;
              setSessionId(event.response.sessionId);
              patchLast((m) => ({ ...m, text: event.response.answer, meta: event.response, pending: false }));
            } else if (event.type === 'error') {
              throw new Error(event.message);
            }
          },
          abort.current.signal,
          imagePayload,
        );
        if (!finished) throw new Error('The answer was interrupted. Ask the question again.');
      } catch (e) {
        setError(e instanceof Error ? e : new Error('The answer could not be completed.'));
        // An answer that never started is removed; one that was started stays, marked as unfinished by the error above.
        setMessages((all) => {
          const last = all[all.length - 1];
          return last?.pending && !last.text ? all.slice(0, -1) : all.map((m) => ({ ...m, pending: false }));
        });
      } finally {
        setStage(null);
        abort.current = null;
        onSessionChange?.();
      }
    },
    [sessionId, stage, onSessionChange],
  );

  const stop = useCallback(() => abort.current?.abort(), []);

  const reset = useCallback(() => {
    abort.current?.abort();
    setSessionId(undefined);
    setMessages([]);
    setStage(null);
    setError(null);
  }, []);

  const open = useCallback(async (id: string) => {
    abort.current?.abort();
    setError(null);
    setStage(null);
    try {
      const s = await assistantApi.session(id);
      setSessionId(s.id);
      setMessages(s.messages.map(fromStored));
    } catch (e) {
      setError(e instanceof Error ? e : new Error('The conversation could not be opened.'));
    }
  }, []);

  return { sessionId, messages, stage, busy, error, send, stop, reset, open, setSessionId };
}
