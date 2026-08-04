/**
 * Exam session persistence: one JSON file per session under `<data>/exams/`.
 *
 * Sessions are small and short-lived, so they're read and written whole. Autosave
 * writes happen on every keystroke batch from the UI, so writes are atomic and
 * coalesced per session id.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { SCORE_MAX, SCORE_MIN, type ExamSession } from '../shared/types.js';

export interface ExamSummary {
  id: string;
  startedAt: string;
  endedAt?: string;
  status: ExamSession['status'];
  seed: string;
  score?: number;
  questionIds: string[];
}

/**
 * The final score for the history list. It only needs pass rates, which live on the
 * session itself, so the history page never has to load the question bank.
 * Kept in step with scoring/score.ts.
 */
function summaryScore(exam: ExamSession): number {
  if (exam.questions.length === 0) return SCORE_MIN;
  const raw =
    exam.questions.reduce(
      (sum, q) => sum + q.submissions.reduce((best, s) => Math.max(best, s.passRate), 0),
      0,
    ) / exam.questions.length;
  return Math.round(SCORE_MIN + raw * (SCORE_MAX - SCORE_MIN));
}

export class ExamStore {
  private readonly dir: string;
  /** Serializes writes per exam so concurrent autosaves can't interleave. */
  private writeChain = new Map<string, Promise<void>>();

  constructor(dir: string) {
    this.dir = dir;
  }

  async init(): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true });
  }

  newId(): string {
    return randomUUID();
  }

  private file(id: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new Error(`invalid exam id: ${id}`);
    return path.join(this.dir, `${id}.json`);
  }

  async get(id: string): Promise<ExamSession | null> {
    try {
      return JSON.parse(await fs.readFile(this.file(id), 'utf8')) as ExamSession;
    } catch {
      return null;
    }
  }

  async save(exam: ExamSession): Promise<void> {
    const previous = this.writeChain.get(exam.id) ?? Promise.resolve();
    const next = previous.then(async () => {
      const target = this.file(exam.id);
      const tmp = `${target}.${process.pid}.tmp`;
      await fs.writeFile(tmp, JSON.stringify(exam), 'utf8');
      await fs.rename(tmp, target);
    });
    this.writeChain.set(exam.id, next.catch(() => undefined));
    await next;
  }

  async delete(id: string): Promise<void> {
    await fs.rm(this.file(id), { force: true });
  }

  /** Newest first. Reads every session; fine for the volumes one person generates. */
  async list(limit = 50): Promise<ExamSummary[]> {
    let files: string[];
    try {
      files = (await fs.readdir(this.dir)).filter((f) => f.endsWith('.json'));
    } catch {
      return [];
    }

    const summaries: ExamSummary[] = [];
    for (const file of files) {
      try {
        const exam = JSON.parse(await fs.readFile(path.join(this.dir, file), 'utf8')) as ExamSession;
        summaries.push({
          id: exam.id,
          startedAt: exam.startedAt,
          ...(exam.endedAt ? { endedAt: exam.endedAt } : {}),
          status: exam.status,
          seed: exam.seed,
          questionIds: exam.questions.map((q) => q.questionId),
          ...(exam.status === 'active' ? {} : { score: summaryScore(exam) }),
        });
      } catch {
        // A corrupt session shouldn't break the history page.
      }
    }

    return summaries.sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, limit);
  }

  /**
   * Question ids from the most recent sessions, so the selector can avoid serving the
   * same problems twice in a row.
   */
  async recentQuestionIds(sessionCount = 5): Promise<string[]> {
    const recent = await this.list(sessionCount);
    return [...new Set(recent.flatMap((s) => s.questionIds))];
  }
}
