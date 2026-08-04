/**
 * Generation pipeline tests with a stubbed provider.
 *
 * These cover everything the model call is wrapped in: schema validation, tag
 * coercion, filling perf expectations from the reference solution, executing that
 * solution against every test, the repair round, novelty checking, and what ends up
 * on disk. The one thing they don't exercise is the network call itself.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { QuestionBank } from '../bank/store.js';
import { detectRuntimes } from '../exec/languages.js';
import { generateQuestions, type GenerateEvent } from './generate.js';
import type { AIProvider, CompletionRequest, CompletionResult } from './provider.js';

/** A provider that replays canned responses in order. */
class StubProvider implements AIProvider {
  readonly id = 'anthropic-api' as const;
  readonly label = 'Stub';
  readonly model = 'stub-model';
  calls: CompletionRequest[] = [];

  constructor(private readonly responses: unknown[]) {}

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    this.calls.push(request);
    const next = this.responses.shift();
    if (next === undefined) throw new Error('stub provider ran out of responses');
    if (next instanceof Error) throw next;
    return { data: next, webSearchUsed: false, model: this.model };
  }
}

/** A valid "sum the array" draft. `overrides` let each test break one thing. */
function draft(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    title: 'Total the Batch Sizes',
    slot: 2,
    difficulty: 'easy',
    targetMinutes: 10,
    tags: {
      topics: ['arrays'],
      patterns: [],
      dataStructures: ['array'],
      complexityTarget: 'O(n)',
      skills: ['edge-cases'],
      custom: [],
    },
    prompt: {
      markdown:
        'A batch processor reports the size of each batch it handled. Return the total number of ' +
        'records processed across every batch.',
      examples: [{ input: [[1, 2, 3]], expected: 6 }],
      constraints: ['0 <= sizes.length <= 10^5'],
    },
    signature: {
      functionName: 'total_records',
      params: [{ name: 'sizes', type: 'int[]' }],
      returns: { type: 'int' },
    },
    compare: { mode: 'exact' },
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[1, 2, 3]], expected: 6 },
      { id: 'e1', kind: 'edge', visible: false, input: [[]], expected: 0 },
      { id: 'e2', kind: 'edge', visible: false, input: [[5]], expected: 5 },
      { id: 'e3', kind: 'edge', visible: false, input: [[-2, 2]], expected: 0 },
      { id: 'e4', kind: 'edge', visible: false, input: [[1000000, 1]], expected: 1000001 },
      { id: 'e5', kind: 'edge', visible: true, input: [[7, 7]], expected: 14 },
    ],
    timeoutMs: 3000,
    referenceSolutions: { python: 'def total_records(sizes):\n    return sum(sizes)\n' },
    ...overrides,
  };
}

async function collect(gen: AsyncGenerator<GenerateEvent>): Promise<GenerateEvent[]> {
  const events: GenerateEvent[] = [];
  for await (const event of gen) events.push(event);
  return events;
}

let dir: string;
let bank: QuestionBank;
const languages = [...(await detectRuntimes()).keys()];

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockgca-gen-'));
  bank = new QuestionBank(dir);
  await bank.load();
});

afterEach(async () => {
  await fs.rm(dir, { recursive: true, force: true });
});

describe('generateQuestions', () => {
  it('verifies a good draft and stores it as validated', async () => {
    const provider = new StubProvider([draft()]);
    const events = await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    const result = events.find((e) => e.type === 'question');
    expect(result).toMatchObject({ status: 'validated', slot: 2, title: 'Total the Batch Sizes' });
    expect(events.at(-1)).toMatchObject({ type: 'done', validated: 1, drafts: 0, failed: 0 });

    const stored = bank.all()[0]!;
    expect(stored.status).toBe('validated');
    expect(stored.validation.refSolutionPassesAll).toBe(true);
    expect(stored.validation.languagesVerified).toContain('python');
    // Provenance is what lets a generated question be told apart later.
    expect(stored.provenance).toMatchObject({ source: 'ai-generated', provider: 'anthropic-api', model: 'stub-model' });
    expect(stored.provenance.promptVersion).toBeTruthy();
    expect(stored.tags.topics).toEqual(['arrays']);

    // And it's on disk under the right slot, ready to be served.
    const files = await fs.readdir(path.join(dir, 'slot-2'));
    expect(files).toHaveLength(1);
  });

  it('computes perf-test expectations from the reference solution', async () => {
    const big = Array.from({ length: 500 }, (_, i) => i);
    const provider = new StubProvider([
      draft({
        tests: [
          ...(draft().tests as unknown[]),
          {
            id: 'p1',
            kind: 'perf',
            visible: false,
            input: [big],
            expected: null,
            expectedFromReference: true,
            timeoutMs: 2000,
          },
        ],
      }),
    ]);

    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    const stored = bank.all()[0]!;
    const perf = stored.tests.find((t) => t.id === 'p1')!;
    expect(perf.expected).toBe((500 * 499) / 2);
    // The flag is cleared once filled, so it can't be re-derived later.
    expect(perf.expectedFromReference).toBeUndefined();
    expect(stored.status).toBe('validated');
  });

  it('refuses to fill perf expectations when a hand-written test already fails', async () => {
    // The reference multiplies instead of summing, so `ex1` fails. Nothing may be
    // derived from a solution that is already known to be wrong.
    const provider = new StubProvider([
      draft({
        referenceSolutions: { python: 'def total_records(sizes):\n    return len(sizes)\n' },
        tests: [
          ...(draft().tests as unknown[]),
          { id: 'p1', kind: 'perf', visible: false, input: [[1, 2, 3, 4]], expected: null, expectedFromReference: true },
        ],
      }),
      new Error('no repair available'),
    ]);

    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    const stored = bank.all()[0]!;
    expect(stored.status).toBe('draft');
    expect(stored.tests.find((t) => t.id === 'p1')?.expected).toBeNull();
    expect(stored.validation.failures?.join(' ')).toMatch(/ex1|were not computed/);
  });

  it('repairs a draft whose expected value is wrong', async () => {
    const broken = draft({
      tests: (draft().tests as Record<string, unknown>[]).map((t) =>
        t.id === 'e2' ? { ...t, expected: 99 } : t,
      ),
    });
    const provider = new StubProvider([broken, draft()]);

    const events = await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    expect(events.some((e) => e.type === 'stage' && e.stage === 'repairing')).toBe(true);
    expect(events.find((e) => e.type === 'question')).toMatchObject({ status: 'validated' });
    expect(provider.calls).toHaveLength(2);
    expect(provider.calls[1]!.prompt).toContain('failed validation');
    expect(bank.all()[0]!.status).toBe('validated');
  });

  it('keeps an unrepairable draft, with the reasons attached', async () => {
    const broken = draft({ tests: (draft().tests as Record<string, unknown>[]).map((t) => ({ ...t, expected: 42 })) });
    const provider = new StubProvider([broken, broken]);

    const events = await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    expect(events.find((e) => e.type === 'question')).toMatchObject({ status: 'draft' });
    expect(events.at(-1)).toMatchObject({ type: 'done', validated: 0, drafts: 1 });

    const stored = bank.all()[0]!;
    expect(stored.status).toBe('draft');
    expect(stored.validation.failures?.length).toBeGreaterThan(0);
    // A draft is never eligible to be served.
    expect(bank.countsBySlot()[2]).toBe(0);
  });

  it('reports a schema-invalid response as a failure without saving anything', async () => {
    const provider = new StubProvider([{ title: 'nope' }]);
    const events = await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    expect(events.find((e) => e.type === 'failed')).toBeTruthy();
    expect(events.at(-1)).toMatchObject({ type: 'done', failed: 1, validated: 0 });
    expect(bank.size()).toBe(0);
  });

  it('demotes an off-vocabulary tag to custom instead of rejecting the question', async () => {
    const provider = new StubProvider([
      draft({
        tags: {
          topics: ['arrays', 'Quantum Computing'],
          patterns: [],
          dataStructures: ['array'],
          complexityTarget: 'O(n)',
          skills: [],
          custom: [],
        },
      }),
    ]);

    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    const stored = bank.all()[0]!;
    expect(stored.tags.topics).toEqual(['arrays']);
    expect(stored.tags.custom).toContain('quantum-computing');
  });

  it('flags a near-duplicate of an existing question as a draft', async () => {
    const provider = new StubProvider([draft(), draft({ title: 'Total the Batch Sizes Again' })]);

    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));
    const events = await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    const second = events.find((e) => e.type === 'question') as Extract<GenerateEvent, { type: 'question' }>;
    expect(second.similarity).toBeGreaterThan(0.7);
    expect(second.status).toBe('draft');
    expect(second.failures.join(' ')).toMatch(/too similar/);
  });

  it('cycles through the requested slots', async () => {
    const provider = new StubProvider([
      draft({ slot: 1, difficulty: 'warmup', title: 'One' }),
      draft({ slot: 3, difficulty: 'medium', title: 'Three' }),
    ]);

    const events = await collect(generateQuestions(bank, provider, languages, { count: 2, slots: [1, 3] }));
    const questions = events.filter((e) => e.type === 'question') as Extract<GenerateEvent, { type: 'question' }>[];

    expect(questions.map((q) => q.slot)).toEqual([1, 3]);
    expect(provider.calls[0]!.prompt).toContain('slot 1');
    expect(provider.calls[1]!.prompt).toContain('slot 3');
  });

  it('tells the model what the bank already holds, so it does not retread', async () => {
    const provider = new StubProvider([draft(), draft({ title: 'Something Else Entirely' })]);
    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));
    await collect(generateQuestions(bank, provider, languages, { count: 1, slots: [2] }));

    expect(provider.calls[1]!.prompt).toContain('Total the Batch Sizes');
  });
});
