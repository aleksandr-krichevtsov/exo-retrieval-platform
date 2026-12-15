import { ApiError, currentToken, handleUnauthorized, json, messageOf, request } from './client';

/** Shapes of the AI assistant service (services/assistant/api.py; the OpenAPI description is at /api/assistant/openapi.json). */
export interface AssistantSource {
  label: string;
  title: string;
  section: string;
  page: number | null;
  kind: string;
  licence: string;
  source: string;
}
export interface AssistantTool {
  name: string;
  arguments: Record<string, unknown>;
  outcome: string;
}
export interface AssistantAnswer {
  sessionId: string;
  messageId: number;
  answer: string;
  language: string;
  intent: string;
  outcome: string;
  sources: AssistantSource[];
  tools: AssistantTool[];
  model: string | null;
  fallbackFrom: string | null;
  degraded: string | null;
  warnings: string[];
  cached: boolean;
  latencyMs: number;
}
export interface AssistantMessage {
  id: number;
  role: 'user' | 'assistant';
  content: string;
  meta: Partial<AssistantAnswer>;
  createdAt: string;
}
export interface AssistantSession {
  id: string;
  title: string;
  createdAt?: string;
  created_at?: string;
  updated_at?: string;
  messages?: number;
}
export interface AssistantSettings {
  formality?: 'formal' | 'neutral' | 'casual';
  length?: 'short' | 'medium' | 'detailed';
  level?: 'beginner' | 'intermediate' | 'expert';
}
export interface AssistantProfile {
  settings: AssistantSettings;
  facts: string[];
}
export interface KnowledgeDocument {
  id: string;
  title: string;
  kind: string;
  licence: string;
  source: string;
  pages?: number;
  chunks?: number;
  builtin?: boolean;
}
export interface KnowledgeOverview {
  stats: { documents?: number; passages?: number; pages?: number; [key: string]: unknown };
  documents: KnowledgeDocument[];
}

export const assistantApi = {
  sessions: () => request<{ sessions: AssistantSession[] }>('/assistant/v1/sessions'),
  session: (id: string) =>
    request<{ id: string; title: string; messages: AssistantMessage[] }>(`/assistant/v1/sessions/${id}`),
  deleteSession: (id: string) => request<null>(`/assistant/v1/sessions/${id}`, { method: 'DELETE' }),
  profile: () => request<AssistantProfile>('/assistant/v1/profile'),
  updateProfile: (body: { settings?: AssistantSettings; addNote?: string; removeNote?: number }) =>
    request<AssistantProfile>('/assistant/v1/profile', { method: 'PUT', body: json(body) }),
  deleteMyData: () => request<{ sessionsDeleted: number }>('/assistant/v1/profile', { method: 'DELETE' }),
  feedback: (messageId: number, rating: 1 | -1) =>
    request<null>('/assistant/v1/feedback', { method: 'POST', body: json({ messageId, rating }) }),
  knowledge: () => request<KnowledgeOverview>('/assistant/v1/knowledge'),
  uploadDocument: (file: File, title: string, licence: string) => {
    const query = new URLSearchParams({ title, licence, filename: file.name, kind: 'paper' });
    return request<KnowledgeDocument>(`/assistant/v1/knowledge/documents?${query}`, {
      method: 'POST',
      body: file,
      headers: { 'content-type': file.type || 'application/octet-stream' },
      timeoutMs: 60000,
    });
  },
};

/** One event of the answer stream (server-sent events of POST /v1/chat/stream). */
export type StreamEvent =
  | { type: 'status'; stage: string; sessionId?: string; tools?: string[] }
  | { type: 'token'; text: string }
  | { type: 'replace'; text: string }
  | { type: 'done'; response: AssistantAnswer }
  | { type: 'error'; code: string; message: string };

/** Splits the text received so far into complete events; returns them and the unfinished rest. */
export function parseEvents(buffer: string): { events: StreamEvent[]; rest: string } {
  const events: StreamEvent[] = [];
  const blocks = buffer.split(/\r?\n\r?\n/);
  const rest = blocks.pop() ?? '';
  for (const block of blocks) {
    const data = block
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart())
      .join('\n');
    if (!data) continue;
    try {
      events.push(JSON.parse(data) as StreamEvent);
    } catch {
      // A damaged event is skipped; the final "done" event carries the whole answer.
    }
  }
  return { events, rest };
}

/**
 * Sends a question and calls `onEvent` for every event as it arrives. Errors before the stream starts (validation, limits,
 * an expired token) come as an ApiError in the platform's common format, like every other call.
 */
export async function streamChat(
  message: string,
  sessionId: string | undefined,
  onEvent: (event: StreamEvent) => void,
  signal?: AbortSignal,
): Promise<void> {
  const headers = new Headers({ 'content-type': 'application/json', accept: 'text/event-stream' });
  const token = currentToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  let res: Response;
  try {
    res = await fetch('/api/assistant/v1/chat/stream', {
      method: 'POST',
      headers,
      body: json({ message, ...(sessionId ? { sessionId } : {}) }),
      signal: signal ?? AbortSignal.timeout(90000),
    });
  } catch {
    throw new ApiError(0, 'The server cannot be reached. Check your connection and try again.');
  }
  if (!res.ok) {
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    if (res.status === 401) handleUnauthorized();
    throw new ApiError(
      res.status,
      messageOf(res.status, body),
      res.headers.get('x-correlation-id') ?? undefined,
      Number(res.headers.get('retry-after')) || undefined,
    );
  }
  if (!res.body) throw new ApiError(0, 'The answer could not be read.');
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    buffer += decoder.decode(value, { stream: !done });
    const parsed = parseEvents(done ? `${buffer}\n\n` : buffer);
    buffer = parsed.rest;
    parsed.events.forEach(onEvent);
    if (done) return;
  }
}
