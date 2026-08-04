import { describe, expect, it } from 'vitest';
import {
  QUESTION_DRAFT_JSON_SCHEMA,
  checkQuestionConsistency,
  coerceTags,
  makeQuestionId,
  questionDraftSchema,
} from './schema.js';

describe('QUESTION_DRAFT_JSON_SCHEMA', () => {
  it('matches the zod draft schema field for field', () => {
    // The JSON Schema is hand-written (for control over the descriptions the model
    // actually reads), so this guards the two from drifting apart.
    const zodKeys = Object.keys(questionDraftSchema.shape).sort();
    const jsonKeys = Object.keys(QUESTION_DRAFT_JSON_SCHEMA.properties).sort();
    expect(jsonKeys).toEqual(zodKeys);
  });

  it('requires everything zod requires', () => {
    const optional = new Set(
      Object.entries(questionDraftSchema.shape)
        .filter(([, value]) => value.isOptional())
        .map(([key]) => key),
    );
    const required = new Set(QUESTION_DRAFT_JSON_SCHEMA.required as readonly string[]);
    for (const key of Object.keys(questionDraftSchema.shape)) {
      expect(required.has(key)).toBe(!optional.has(key));
    }
  });

  it('is closed to extra properties, so strict output stays predictable', () => {
    expect(QUESTION_DRAFT_JSON_SCHEMA.additionalProperties).toBe(false);
  });
});

describe('checkQuestionConsistency', () => {
  const base = {
    signature: { params: [{ name: 'a' }, { name: 'b' }] },
    tests: [
      { id: 't1', input: [1, 2], visible: true },
      { id: 't2', input: [3, 4], visible: false },
    ],
    prompt: { examples: [{ input: [1, 2] }] },
    referenceSolutions: { python: 'x' },
  };

  it('accepts a consistent question', () => {
    expect(checkQuestionConsistency(base)).toEqual([]);
  });

  it('catches a test whose arity does not match the signature', () => {
    const problems = checkQuestionConsistency({
      ...base,
      tests: [...base.tests, { id: 't3', input: [1], visible: false }],
    });
    expect(problems.join(' ')).toMatch(/t3.*1 argument.*takes 2/);
  });

  it('catches an example whose arity does not match', () => {
    const problems = checkQuestionConsistency({ ...base, prompt: { examples: [{ input: [1] }] } });
    expect(problems.join(' ')).toMatch(/example 1/);
  });

  it('catches duplicate test ids', () => {
    const problems = checkQuestionConsistency({
      ...base,
      tests: [...base.tests, { id: 't1', input: [9, 9], visible: false }],
    });
    expect(problems.join(' ')).toMatch(/duplicate test ids: t1/);
  });

  it('requires both a visible and a hidden test', () => {
    expect(
      checkQuestionConsistency({ ...base, tests: base.tests.map((t) => ({ ...t, visible: true })) }).join(' '),
    ).toMatch(/hidden/);
    expect(
      checkQuestionConsistency({ ...base, tests: base.tests.map((t) => ({ ...t, visible: false })) }).join(' '),
    ).toMatch(/visible/);
  });

  it('requires at least one reference solution', () => {
    expect(checkQuestionConsistency({ ...base, referenceSolutions: {} }).join(' ')).toMatch(/reference solution/);
  });
});

describe('coerceTags', () => {
  it('keeps known vocabulary and demotes the rest to custom', () => {
    const tags = coerceTags({
      topics: ['arrays', 'Quantum Tunnelling'],
      patterns: ['frequency-map'],
      dataStructures: ['hashmap'],
      complexityTarget: 'O(n)',
      skills: ['edge-cases'],
      custom: ['mine'],
    });

    expect(tags.topics).toEqual(['arrays']);
    expect(tags.custom).toEqual(expect.arrayContaining(['mine', 'quantum-tunnelling']));
  });

  it('normalizes spacing and case before matching', () => {
    expect(coerceTags({ topics: ['Dynamic Programming', 'BINARY_SEARCH'] }).topics).toEqual([
      'dynamic-programming',
      'binary-search',
    ]);
  });

  it('deduplicates', () => {
    expect(coerceTags({ topics: ['arrays', 'arrays'] }).topics).toEqual(['arrays']);
  });

  it('survives entirely missing or malformed input', () => {
    expect(coerceTags(undefined).topics).toEqual([]);
    expect(coerceTags({ topics: 'not-an-array' }).topics).toEqual([]);
    expect(coerceTags({}).complexityTarget).toBe('unspecified');
  });
});

describe('makeQuestionId', () => {
  it('is stable for the same title and slot', () => {
    expect(makeQuestionId('Peak Load', 3)).toBe(makeQuestionId('Peak Load', 3));
  });

  it('encodes the slot and a readable slug', () => {
    expect(makeQuestionId('Peak Load Per Window', 3)).toMatch(/^q3-peak-load-per-window-[0-9a-f]{6}$/);
  });

  it('separates questions that differ only by slot or salt', () => {
    expect(makeQuestionId('Same', 1)).not.toBe(makeQuestionId('Same', 2));
    expect(makeQuestionId('Same', 1, 'a')).not.toBe(makeQuestionId('Same', 1, 'b'));
  });

  it('produces a filesystem-safe id from a hostile title', () => {
    expect(makeQuestionId('../../etc/passwd <script>', 1)).toMatch(/^q1-[a-z0-9-]*-[0-9a-f]{6}$/);
  });
});
