/** Typed client for the local API. */
import type {
  BankIndex,
  LanguageId,
  Question,
  QuestionExample,
  QuestionSignature,
  RunOutcome,
  ScoreReport,
  Slot,
  TestResult,
} from '@shared/types';

export interface AvailableLanguage {
  id: LanguageId;
  label: string;
  monacoLanguage: string;
  version: string;
}

export interface Health {
  ok: boolean;
  version: string;
  bankDir: string;
  dataDir: string;
  questionCount: number;
  countsBySlot: Record<string, number>;
  languages: AvailableLanguage[];
  loadWarnings: { file: string; reason: string }[];
}

export interface PublicQuestion {
  id: string;
  title: string;
  slot: Slot;
  difficulty: string;
  targetMinutes: number;
  topics: string[];
  complexityTarget: string;
  markdown: string;
  examples: QuestionExample[];
  constraints: string[];
  signature: QuestionSignature;
  visibleTests: { id: string; input: unknown[]; expected: unknown; explanation?: string }[];
  hiddenTestCount: number;
  totalTests: number;
  timeoutMs: number;
  starters: Partial<Record<LanguageId, string>>;
}

export interface ExamQuestionView {
  slot: Slot;
  question: PublicQuestion;
  language: LanguageId;
  code: string;
  timeSpentMs: number;
  submissions: { at: string; language: LanguageId; passed: number; total: number; passRate: number }[];
  bestPassRate: number;
}

export interface Exam {
  id: string;
  startedAt: string;
  endedAt?: string;
  status: 'active' | 'finished' | 'expired';
  durationMs: number;
  remainingMs: number;
  seed: string;
  defaultLanguage: LanguageId;
  questions: ExamQuestionView[];
}

export interface ReportDetail {
  slot: Slot;
  questionId: string;
  title: string;
  topics: string[];
  complexityTarget: string;
  language: LanguageId;
  code: string;
  submissions: number;
  results: TestResult[];
  referenceSolutions: Partial<Record<LanguageId, string>>;
}

export interface FullReport extends ScoreReport {
  examId: string;
  seed: string;
  startedAt: string;
  endedAt?: string;
  status: string;
  durationMs: number;
  details: ReportDetail[];
}

export interface ExamSummary {
  id: string;
  startedAt: string;
  endedAt?: string;
  status: string;
  seed: string;
  questionIds: string[];
  /** Absent while the exam is still active. */
  score?: number;
}

export interface BankFacet {
  value: string;
  count: number;
}

export interface BankListing {
  questions: BankIndex['questions'];
  total: number;
  facets: { topics: BankFacet[]; patterns: BankFacet[]; sources: BankFacet[]; statuses: BankFacet[] };
}

export interface ProviderDescription {
  id: 'claude-code' | 'anthropic-api';
  label: string;
  available: boolean;
  detail: string;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body?: unknown,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
  });

  const text = await response.text();
  const payload: unknown = text ? JSON.parse(text) : {};

  if (!response.ok) {
    const message =
      typeof payload === 'object' && payload !== null && 'error' in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new ApiError(message, response.status, payload);
  }

  return payload as T;
}

const post = <T>(path: string, body?: unknown): Promise<T> =>
  request<T>(path, { method: 'POST', body: JSON.stringify(body ?? {}) });

export const api = {
  health: () => request<Health>('/health'),

  bank: (params: Record<string, string> = {}) => {
    const query = new URLSearchParams(Object.entries(params).filter(([, v]) => v)).toString();
    return request<BankListing>(`/bank${query ? `?${query}` : ''}`);
  },
  question: (id: string) => request<{ question: Question }>(`/bank/${id}`),
  setStatus: (id: string, status: string) =>
    request<{ question: Question }>(`/bank/${id}`, { method: 'PATCH', body: JSON.stringify({ status }) }),
  deleteQuestion: (id: string) => request<{ ok: true }>(`/bank/${id}`, { method: 'DELETE' }),
  validateQuestion: (id: string) =>
    post<{ question: Question; outcomes: Record<string, { passed: number; total: number; error?: string }> }>(
      `/bank/${id}/validate`,
    ),

  createExam: (body: {
    seed?: string;
    language?: LanguageId;
    durationMinutes?: number;
    topicsAny?: string[];
    allowRepeats?: boolean;
  }) => post<{ exam: Exam; relaxations: string[] }>('/exams', body),
  exam: (id: string) => request<{ exam: Exam }>(`/exams/${id}`),
  exams: () => request<{ exams: ExamSummary[] }>('/exams'),
  deleteExam: (id: string) => request<{ ok: true }>(`/exams/${id}`, { method: 'DELETE' }),

  saveState: (id: string, body: { slot: Slot; code?: string; language?: LanguageId; timeSpentDeltaMs?: number }) =>
    request<{ ok: true; remainingMs: number }>(`/exams/${id}/state`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  run: (id: string, body: { slot: Slot; code: string; language: LanguageId; scope: 'visible' | 'all' }) =>
    post<{ outcome: RunOutcome; remainingMs: number }>(`/exams/${id}/run`, body),
  submit: (id: string, body: { slot: Slot; code: string; language: LanguageId }) =>
    post<{ outcome: RunOutcome; bestPassRate: number; remainingMs: number }>(`/exams/${id}/submit`, body),
  finish: (id: string) => post<{ report: FullReport }>(`/exams/${id}/finish`),
  report: (id: string) => request<{ report: FullReport }>(`/exams/${id}/report`),

  providers: () =>
    request<{ providers: ProviderDescription[]; configured: string | null }>('/generate/providers'),
};

/**
 * Streams newline-delimited generation events. The pipeline can run for minutes, so
 * the UI shows each event as it lands rather than waiting for the whole response.
 */
export async function* streamGeneration(
  body: {
    count: number;
    slots: Slot[];
    topicsEmphasize?: string[];
    topicsAvoid?: string[];
    allowWebSearch?: boolean;
    provider?: string;
  },
  signal?: AbortSignal,
): AsyncGenerator<Record<string, unknown>> {
  const response = await fetch('/api/generate', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    ...(signal ? { signal } : {}),
  });

  if (!response.ok) {
    const text = await response.text();
    let message = `Generation failed (${response.status})`;
    try {
      message = String((JSON.parse(text) as { error?: unknown }).error ?? message);
    } catch {
      /* keep the default */
    }
    throw new ApiError(message, response.status);
  }

  const reader = response.body?.getReader();
  if (!reader) throw new Error('This browser cannot stream the generation response.');

  const decoder = new TextDecoder();
  let buffer = '';

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let newline: number;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (line) yield JSON.parse(line) as Record<string, unknown>;
    }
  }
}
