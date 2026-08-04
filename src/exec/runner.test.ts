import { describe, expect, it } from 'vitest';
import type { Question } from '../shared/types.js';
import { detectRuntimes } from './languages.js';
import { runTests } from './runner.js';

/** Minimal question: sum an array of ints. */
function makeQuestion(overrides: Partial<Question> = {}): Question {
  const now = new Date().toISOString();
  return {
    id: 'q1-sum-test-000000',
    schemaVersion: 1,
    title: 'Sum',
    slot: 1,
    difficulty: 'warmup',
    targetMinutes: 5,
    tags: {
      topics: ['arrays'],
      patterns: [],
      dataStructures: ['array'],
      complexityTarget: 'O(n)',
      skills: ['edge-cases'],
      custom: [],
    },
    prompt: {
      markdown: 'Return the sum of the array. This statement is long enough to satisfy validation.',
      examples: [{ input: [[1, 2, 3]], expected: 6 }],
      constraints: ['0 <= n <= 1000'],
    },
    signature: {
      functionName: 'total',
      params: [{ name: 'nums', type: 'int[]' }],
      returns: { type: 'int' },
    },
    compare: { mode: 'exact' },
    tests: [
      { id: 't1', kind: 'example', visible: true, input: [[1, 2, 3]], expected: 6 },
      { id: 't2', kind: 'edge', visible: false, input: [[]], expected: 0 },
      { id: 't3', kind: 'edge', visible: false, input: [[-5, 5]], expected: 0 },
    ],
    timeoutMs: 4000,
    referenceSolutions: { python: 'def total(nums):\n    return sum(nums)\n' },
    status: 'validated',
    provenance: { source: 'handwritten' },
    validation: { languagesVerified: ['python'], refSolutionPassesAll: true },
    stats: { timesServed: 0, avgPassRate: null },
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

const runtimes = await detectRuntimes();
const hasPython = runtimes.has('python');

describe('runTests (javascript)', () => {
  it('passes every test for a correct solution', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { return nums.reduce((a, b) => a + b, 0); }',
      scope: 'all',
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.passed).toBe(3);
    expect(outcome.passRate).toBe(1);
  });

  it('awards partial credit for a partly-correct solution', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      // Wrong on the empty array (returns undefined), right on the others.
      code: 'function total(nums) { if (nums.length === 0) return undefined; return nums.reduce((a, b) => a + b, 0); }',
      scope: 'all',
    });

    expect(outcome.passed).toBe(2);
    expect(outcome.results.find((r) => r.testId === 't2')?.status).toBe('failed');
  });

  it('reports a thrown exception as an error without losing other tests', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { if (nums.length === 0) throw new Error("boom"); return nums.reduce((a, b) => a + b, 0); }',
      scope: 'all',
    });

    const failing = outcome.results.find((r) => r.testId === 't2');
    expect(failing?.status).toBe('error');
    expect(failing?.stderr).toContain('boom');
    expect(outcome.passed).toBe(2);
  });

  it('surfaces a syntax error as a compile error', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { return nums.reduce((a, b => a + b, 0); }',
      scope: 'all',
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.compileError).toBeTruthy();
    expect(outcome.passed).toBe(0);
  });

  it('reports a missing function rather than crashing', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function somethingElse(nums) { return 0; }',
      scope: 'all',
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.compileError).toContain('total');
  });

  it('times out the offending test but still credits the rest', async () => {
    const question = makeQuestion({ timeoutMs: 1000 });
    const outcome = await runTests({
      question,
      language: 'javascript',
      // Hangs only on the empty-array test.
      code: 'function total(nums) { if (nums.length === 0) { while (true) {} } return nums.reduce((a, b) => a + b, 0); }',
      scope: 'all',
    });

    expect(outcome.results.find((r) => r.testId === 't2')?.status).toBe('timeout');
    expect(outcome.passed).toBe(2);
  }, 30_000);

  it('runs only visible tests when scope is visible', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { return nums.reduce((a, b) => a + b, 0); }',
      scope: 'visible',
    });

    expect(outcome.total).toBe(1);
  });

  it('hides inputs and expected values for hidden tests', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { return nums.reduce((a, b) => a + b, 0); }',
      scope: 'all',
    });

    const hidden = outcome.results.find((r) => r.testId === 't2');
    expect(hidden?.expected).toBeUndefined();
    expect(hidden?.input).toBeUndefined();
  });

  it('captures console output from the candidate without breaking the protocol', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'javascript',
      code: 'function total(nums) { console.log("debugging", nums.length); return nums.reduce((a, b) => a + b, 0); }',
      scope: 'visible',
    });

    expect(outcome.passed).toBe(1);
    expect(outcome.results[0]?.stderr).toContain('debugging');
  });
});

describe.skipIf(!hasPython)('runTests (python)', () => {
  it('passes every test for a correct solution', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'python',
      code: 'def total(nums):\n    return sum(nums)\n',
      scope: 'all',
    });

    expect(outcome.ok).toBe(true);
    expect(outcome.passed).toBe(3);
  });

  it('reports a traceback for a runtime error', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'python',
      code: 'def total(nums):\n    return sum(nums) / len(nums)\n',
      scope: 'all',
    });

    expect(outcome.results.find((r) => r.testId === 't2')?.status).toBe('error');
    expect(outcome.results.find((r) => r.testId === 't2')?.stderr).toContain('ZeroDivisionError');
  });

  it('surfaces an indentation error as a compile error', async () => {
    const outcome = await runTests({
      question: makeQuestion(),
      language: 'python',
      code: 'def total(nums):\nreturn sum(nums)\n',
      scope: 'all',
    });

    expect(outcome.ok).toBe(false);
    expect(outcome.compileError).toBeTruthy();
  });

  it('normalizes python-only types like sets and tuples', async () => {
    const question = makeQuestion({
      signature: { functionName: 'total', params: [{ name: 'nums', type: 'int[]' }], returns: { type: 'int[]' } },
      compare: { mode: 'unordered' },
      tests: [{ id: 't1', kind: 'example', visible: true, input: [[3, 1, 2, 1]], expected: [1, 2, 3] }],
    });

    const outcome = await runTests({
      question,
      language: 'python',
      code: 'def total(nums):\n    return set(nums)\n',
      scope: 'all',
    });

    expect(outcome.passed).toBe(1);
  });
});
