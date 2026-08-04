/**
 * The question bank: one JSON file per question under `<bank>/slot-<n>/<id>.json`.
 *
 * Files rather than a database, deliberately -- questions stay diffable, reviewable
 * and shareable as git-tracked packs, and mockGCA keeps zero native dependencies.
 * The whole bank is held in memory (questions are a few KB each) with `index.json`
 * regenerated on write so the browser UI can filter without reading every file.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import {
  SLOTS,
  type BankIndex,
  type LanguageId,
  type Question,
  type QuestionIndexEntry,
  type QuestionSource,
  type QuestionStatus,
  type Slot,
} from '../shared/types.js';
import { assertSafeId, seedQuestionsDir } from '../paths.js';
import { formatQuestionJson } from './format.js';
import { questionSchema } from './schema.js';

export interface BankFilter {
  slots?: Slot[];
  status?: QuestionStatus[];
  source?: QuestionSource[];
  /** Question must carry at least one of these topics. */
  topicsAny?: string[];
  /** Question must carry none of these topics. */
  topicsNone?: string[];
  /** Substring match against title and statement. */
  search?: string;
  language?: LanguageId;
}

export interface LoadReport {
  loaded: number;
  /** Files that failed to parse or validate, with the reason. Never fatal. */
  skipped: { file: string; reason: string }[];
}

export class QuestionBank {
  readonly dir: string;
  private questions = new Map<string, Question>();
  private lastLoad: LoadReport = { loaded: 0, skipped: [] };

  constructor(dir: string) {
    this.dir = dir;
  }

  /**
   * Creates the bank directory if needed and copies the packaged seed questions in
   * on first run, so a fresh install has a playable exam before spending any tokens.
   */
  async init(): Promise<LoadReport> {
    await fs.mkdir(this.dir, { recursive: true });
    if (await this.isEmpty()) {
      await this.copySeedQuestions();
    }
    return this.load();
  }

  private async isEmpty(): Promise<boolean> {
    for (const slot of SLOTS) {
      const entries = await safeReadDir(path.join(this.dir, `slot-${slot}`));
      if (entries.some((f) => f.endsWith('.json'))) return false;
    }
    return true;
  }

  private async copySeedQuestions(): Promise<void> {
    const seedDir = seedQuestionsDir();
    for (const slot of SLOTS) {
      const from = path.join(seedDir, `slot-${slot}`);
      const files = (await safeReadDir(from)).filter((f) => f.endsWith('.json'));
      if (files.length === 0) continue;
      const to = path.join(this.dir, `slot-${slot}`);
      await fs.mkdir(to, { recursive: true });
      for (const file of files) {
        await fs.copyFile(path.join(from, file), path.join(to, file));
      }
    }
  }

  /** Reads every question from disk. Invalid files are reported, never thrown. */
  async load(): Promise<LoadReport> {
    const report: LoadReport = { loaded: 0, skipped: [] };
    this.questions.clear();

    for (const slot of SLOTS) {
      const slotDir = path.join(this.dir, `slot-${slot}`);
      for (const file of (await safeReadDir(slotDir)).filter((f) => f.endsWith('.json'))) {
        const full = path.join(slotDir, file);
        try {
          const parsed = questionSchema.parse(JSON.parse(await fs.readFile(full, 'utf8')));
          this.questions.set(parsed.id, parsed as Question);
          report.loaded++;
        } catch (err) {
          report.skipped.push({ file: full, reason: err instanceof Error ? err.message : String(err) });
        }
      }
    }

    this.lastLoad = report;
    await this.writeIndex();
    return report;
  }

  get loadReport(): LoadReport {
    return this.lastLoad;
  }

  all(): Question[] {
    return [...this.questions.values()];
  }

  get(id: string): Question | undefined {
    return this.questions.get(id);
  }

  size(): number {
    return this.questions.size;
  }

  /** Counts per slot for questions eligible to be served (validated only). */
  countsBySlot(): Record<Slot, number> {
    const counts = { 1: 0, 2: 0, 3: 0, 4: 0 } as Record<Slot, number>;
    for (const q of this.questions.values()) {
      if (q.status === 'validated') counts[q.slot]++;
    }
    return counts;
  }

  filter(f: BankFilter = {}): Question[] {
    const search = f.search?.trim().toLowerCase();
    return this.all().filter((q) => {
      if (f.slots?.length && !f.slots.includes(q.slot)) return false;
      if (f.status?.length && !f.status.includes(q.status)) return false;
      if (f.source?.length && !f.source.includes(q.provenance.source)) return false;
      if (f.language && !(f.language in q.referenceSolutions)) return false;
      if (f.topicsAny?.length && !q.tags.topics.some((t) => f.topicsAny!.includes(t))) return false;
      if (f.topicsNone?.length && q.tags.topics.some((t) => f.topicsNone!.includes(t))) return false;
      if (search) {
        const hay = `${q.title} ${q.prompt.markdown} ${q.tags.topics.join(' ')} ${q.tags.custom.join(' ')}`;
        if (!hay.toLowerCase().includes(search)) return false;
      }
      return true;
    });
  }

  async save(question: Question): Promise<void> {
    assertSafeId(question.id);
    const slotDir = path.join(this.dir, `slot-${question.slot}`);
    await fs.mkdir(slotDir, { recursive: true });

    // If the slot changed, drop the file from the old location.
    const existing = this.questions.get(question.id);
    if (existing && existing.slot !== question.slot) {
      await fs.rm(path.join(this.dir, `slot-${existing.slot}`, `${question.id}.json`), { force: true });
    }

    const record: Question = { ...question, updatedAt: new Date().toISOString() };
    await writeJsonAtomic(path.join(slotDir, `${record.id}.json`), record);
    this.questions.set(record.id, record);
    await this.writeIndex();
  }

  async delete(id: string): Promise<boolean> {
    const q = this.questions.get(id);
    if (!q) return false;
    assertSafeId(id);
    await fs.rm(path.join(this.dir, `slot-${q.slot}`, `${id}.json`), { force: true });
    this.questions.delete(id);
    await this.writeIndex();
    return true;
  }

  /** Records that a question was served and folds the result into its rolling average. */
  async recordServed(id: string, passRate: number | null): Promise<void> {
    const q = this.questions.get(id);
    if (!q) return;
    const served = q.stats.timesServed + 1;
    const avg =
      passRate === null
        ? q.stats.avgPassRate
        : q.stats.avgPassRate === null
          ? passRate
          : (q.stats.avgPassRate * q.stats.timesServed + passRate) / served;
    await this.save({ ...q, stats: { timesServed: served, avgPassRate: avg } });
  }

  index(): BankIndex {
    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      questions: this.all()
        .map(toIndexEntry)
        .sort((a, b) => a.slot - b.slot || a.title.localeCompare(b.title)),
    };
  }

  private async writeIndex(): Promise<void> {
    await writeJsonAtomic(path.join(this.dir, 'index.json'), this.index());
  }

  /**
   * Nearest existing question by statement similarity, used to keep the AI from
   * regenerating what the bank already has.
   */
  nearest(text: string, excludeId?: string): { id: string; similarity: number } | null {
    const target = tokenize(text);
    let best: { id: string; similarity: number } | null = null;
    for (const q of this.questions.values()) {
      if (q.id === excludeId) continue;
      const similarity = jaccard(target, tokenize(`${q.title} ${q.prompt.markdown}`));
      if (!best || similarity > best.similarity) best = { id: q.id, similarity };
    }
    return best;
  }
}

export function toIndexEntry(q: Question): QuestionIndexEntry {
  return {
    id: q.id,
    title: q.title,
    slot: q.slot,
    difficulty: q.difficulty,
    targetMinutes: q.targetMinutes,
    status: q.status,
    source: q.provenance.source,
    topics: q.tags.topics,
    patterns: q.tags.patterns,
    dataStructures: q.tags.dataStructures,
    skills: q.tags.skills,
    complexityTarget: q.tags.complexityTarget,
    custom: q.tags.custom,
    testCount: q.tests.length,
    languages: Object.keys(q.referenceSolutions) as LanguageId[],
    createdAt: q.createdAt,
    updatedAt: q.updatedAt,
  };
}

/** Lowercased word set, stopwords dropped -- enough signal for a similarity check. */
export function tokenize(text: string): Set<string> {
  const stop = new Set([
    'the', 'a', 'an', 'of', 'to', 'in', 'is', 'are', 'and', 'or', 'for', 'be',
    'that', 'with', 'as', 'you', 'your', 'it', 'if', 'each', 'any', 'all', 'return',
    'given', 'array', 'string', 'integer', 'number', 'list', 'this', 'from', 'at',
  ]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length > 2 && !stop.has(w)),
  );
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const v of a) if (b.has(v)) intersection++;
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

async function safeReadDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch {
    return [];
  }
}

/** Write to a temp file then rename, so a crash can't leave a half-written question. */
async function writeJsonAtomic(file: string, data: unknown): Promise<void> {
  const tmp = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmp, formatQuestionJson(data), 'utf8');
  await fs.rename(tmp, file);
}
