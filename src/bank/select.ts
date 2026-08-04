/**
 * Picks the four questions for an exam: one per slot, seeded so that sharing a seed
 * reproduces the exact same paper.
 */
import { SLOTS, type Question, type Slot } from '../shared/types.js';
import type { BankFilter, QuestionBank } from './store.js';

export interface SelectionOptions {
  seed: string;
  /** Question ids served recently; avoided unless a slot would otherwise be empty. */
  recentIds?: string[];
  /** Extra constraints from the UI (topic emphasis, language, etc.). */
  filter?: BankFilter;
  /**
   * Set when the user supplied the seed themselves, which is a request for an exact
   * paper. Rotation heuristics (recent-repeat avoidance, least-served preference) are
   * skipped, because they depend on mutable stats and would make the same seed draw
   * differently over time.
   */
  exactSeed?: boolean;
}

export interface SelectionResult {
  questions: Question[];
  /** Slots where a constraint had to be dropped, surfaced to the user. */
  relaxations: string[];
}

/** Deterministic PRNG (mulberry32) seeded from an arbitrary string. */
export function makeRng(seed: string): () => number {
  let h = 1779033703 ^ seed.length;
  for (let i = 0; i < seed.length; i++) {
    h = Math.imul(h ^ seed.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pick<T>(items: T[], rng: () => number): T {
  return items[Math.floor(rng() * items.length)]!;
}

export function generateSeed(): string {
  return Math.random().toString(36).slice(2, 10);
}

export class NotEnoughQuestionsError extends Error {
  constructor(readonly emptySlots: Slot[]) {
    super(
      `The bank has no validated question for slot ${emptySlots.join(', ')}. ` +
        'Use "Find new questions" to generate some, or relax your filters.',
    );
    this.name = 'NotEnoughQuestionsError';
  }
}

/**
 * One question per slot. Candidates are narrowed in stages and each stage is only
 * relaxed when it would otherwise leave a slot empty, so filters are honored when
 * they can be and never block an exam when they can't.
 */
export function selectExamQuestions(bank: QuestionBank, options: SelectionOptions): SelectionResult {
  const rng = makeRng(options.seed);
  const recent = new Set(options.recentIds ?? []);
  const relaxations: string[] = [];
  const chosen: Question[] = [];
  const emptySlots: Slot[] = [];
  // Guards against the same question filling two slots when it fits both.
  const taken = new Set<string>();

  for (const slot of SLOTS) {
    const validated = bank
      .filter({ ...options.filter, slots: [slot], status: ['validated'] })
      .filter((q) => !taken.has(q.id));

    if (validated.length === 0) {
      // The filter itself may be what emptied the slot -- try again without it.
      const unfiltered = bank.filter({ slots: [slot], status: ['validated'] }).filter((q) => !taken.has(q.id));
      if (unfiltered.length === 0) {
        emptySlots.push(slot);
        continue;
      }
      relaxations.push(`Slot ${slot}: no question matched your filters, so they were ignored for this slot.`);
      const question = pick(unfiltered, rng);
      taken.add(question.id);
      chosen.push(question);
      continue;
    }

    let candidates = validated;

    if (!options.exactSeed) {
      const unseen = validated.filter((q) => !recent.has(q.id));
      if (unseen.length === 0) {
        relaxations.push(`Slot ${slot}: every question has been served recently, so one was repeated.`);
      }
      // Prefer the least-served questions so the bank gets even coverage over time.
      const pool = unseen.length > 0 ? unseen : validated;
      const fewestServed = Math.min(...pool.map((q) => q.stats.timesServed));
      candidates = pool.filter((q) => q.stats.timesServed === fewestServed);
    } else {
      // A user-supplied seed must always draw the same paper, so the pool has to be
      // ordered independently of anything that changes as exams are taken.
      candidates = [...validated].sort((a, b) => a.id.localeCompare(b.id));
    }

    const question = pick(candidates, rng);
    taken.add(question.id);
    chosen.push(question);
  }

  if (emptySlots.length > 0) throw new NotEnoughQuestionsError(emptySlots);

  return { questions: chosen, relaxations };
}
