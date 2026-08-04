import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { NotEnoughQuestionsError, makeRng, selectExamQuestions } from './select.js';
import { QuestionBank } from './store.js';
import type { Question, Slot } from '../shared/types.js';

function question(slot: Slot, id: string, overrides: Partial<Question> = {}): Question {
  const now = '2026-01-01T00:00:00.000Z';
  return {
    id,
    schemaVersion: 1,
    title: id,
    slot,
    difficulty: 'medium',
    targetMinutes: 15,
    tags: {
      topics: ['arrays'],
      patterns: [],
      dataStructures: ['array'],
      complexityTarget: 'O(n)',
      skills: [],
      custom: [],
    },
    prompt: {
      markdown: `A statement for ${id} that is comfortably long enough to satisfy the schema minimum.`,
      examples: [{ input: [[1]], expected: 1 }],
      constraints: ['n >= 0'],
    },
    signature: { functionName: 'solve', params: [{ name: 'a', type: 'int[]' }], returns: { type: 'int' } },
    compare: { mode: 'exact' },
    tests: [
      { id: 't1', kind: 'example', visible: true, input: [[1]], expected: 1 },
      { id: 't2', kind: 'edge', visible: false, input: [[]], expected: 0 },
    ],
    timeoutMs: 3000,
    referenceSolutions: { python: 'def solve(a):\n    return sum(a)\n' },
    status: 'validated',
    provenance: { source: 'handwritten' },
    validation: { languagesVerified: ['python'], refSolutionPassesAll: true },
    stats: { timesServed: 0, avgPassRate: null },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

let dir: string;
let bank: QuestionBank;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockgca-select-'));
  bank = new QuestionBank(dir);
  await bank.load();
  for (const slot of [1, 2, 3, 4] as Slot[]) {
    for (const n of ['a', 'b', 'c']) {
      await bank.save(question(slot, `q${slot}-${n}`));
    }
  }
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('makeRng', () => {
  it('is deterministic for a given seed', () => {
    const a = makeRng('seed');
    const b = makeRng('seed');
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });

  it('differs between seeds', () => {
    expect(makeRng('one')()).not.toBe(makeRng('two')());
  });

  it('stays within [0, 1)', () => {
    const rng = makeRng('range');
    for (let i = 0; i < 500; i++) {
      const value = rng();
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(1);
    }
  });
});

describe('selectExamQuestions', () => {
  it('draws exactly one question per slot', () => {
    const { questions } = selectExamQuestions(bank, { seed: 'abc' });
    expect(questions.map((q) => q.slot)).toEqual([1, 2, 3, 4]);
    expect(new Set(questions.map((q) => q.id)).size).toBe(4);
  });

  it('reproduces the same paper for an exact seed', () => {
    const first = selectExamQuestions(bank, { seed: 'fixed', exactSeed: true });
    const second = selectExamQuestions(bank, { seed: 'fixed', exactSeed: true });
    expect(first.questions.map((q) => q.id)).toEqual(second.questions.map((q) => q.id));
  });

  it('keeps an exact seed stable even after serve counts change', async () => {
    const before = selectExamQuestions(bank, { seed: 'fixed', exactSeed: true });
    // Rotation heuristics key off timesServed; an exact seed must ignore them.
    await bank.recordServed(before.questions[0]!.id, 1);
    await bank.recordServed(before.questions[1]!.id, 0.5);
    const after = selectExamQuestions(bank, { seed: 'fixed', exactSeed: true });
    expect(after.questions.map((q) => q.id)).toEqual(before.questions.map((q) => q.id));
  });

  it('avoids recently served questions', () => {
    const recentIds = ['q1-a', 'q1-b'];
    for (const seed of ['s1', 's2', 's3', 's4', 's5']) {
      const { questions } = selectExamQuestions(bank, { seed, recentIds });
      expect(questions.find((q) => q.slot === 1)!.id).toBe('q1-c');
    }
  });

  it('repeats a question rather than failing when everything was served recently', () => {
    const recentIds = bank.all().map((q) => q.id);
    const { questions, relaxations } = selectExamQuestions(bank, { seed: 's', recentIds });
    expect(questions).toHaveLength(4);
    expect(relaxations.length).toBeGreaterThan(0);
    expect(relaxations[0]).toMatch(/served recently/);
  });

  it('prefers the least-served question', async () => {
    await bank.recordServed('q1-a', 1);
    await bank.recordServed('q1-a', 1);
    await bank.recordServed('q1-b', 1);
    // Only q1-c is still unserved, so every seed must land on it.
    for (const seed of ['x', 'y', 'z']) {
      expect(selectExamQuestions(bank, { seed }).questions.find((q) => q.slot === 1)!.id).toBe('q1-c');
    }
  });

  it('never serves a draft or retired question', async () => {
    for (const n of ['a', 'b', 'c']) {
      await bank.save(question(2, `q2-${n}`, { status: 'draft' }));
    }
    expect(() => selectExamQuestions(bank, { seed: 's' })).toThrow(NotEnoughQuestionsError);
  });

  it('names the empty slots when it cannot fill them', async () => {
    for (const n of ['a', 'b', 'c']) await bank.delete(`q3-${n}`);
    try {
      selectExamQuestions(bank, { seed: 's' });
      expect.unreachable('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(NotEnoughQuestionsError);
      expect((err as NotEnoughQuestionsError).emptySlots).toEqual([3]);
    }
  });

  it('drops a filter for one slot rather than failing the whole exam', async () => {
    await bank.save(question(4, 'q4-a', { tags: { ...question(4, 'x').tags, topics: ['graph'] } }));
    const { questions, relaxations } = selectExamQuestions(bank, {
      seed: 's',
      filter: { topicsAny: ['graph'] },
    });
    expect(questions).toHaveLength(4);
    // Slots 1-3 have no graph question, so the filter is dropped there and reported.
    expect(relaxations.some((r) => r.includes('filters'))).toBe(true);
  });
});
