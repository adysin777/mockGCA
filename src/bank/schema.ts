/**
 * Validation for everything that enters the question bank.
 *
 * Two shapes matter here:
 *   - `questionSchema`      the full on-disk record, validated on every load.
 *   - `questionDraftSchema` the leaner payload the AI produces. The generator
 *                           enriches a draft into a full question (id, timestamps,
 *                           provenance, validation, stats).
 *
 * `QUESTION_DRAFT_JSON_SCHEMA` is the same draft expressed as JSON Schema, handed to
 * the model as a strict structured-output contract. `schema.test.ts` guards the two
 * against drifting apart.
 */
import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  DATA_STRUCTURES,
  PATTERNS,
  SKILLS,
  TOPICS,
  type DataStructure,
  type Pattern,
  type Question,
  type QuestionTags,
  type Skill,
  type Topic,
} from '../shared/types.js';

const valueType = z.enum([
  'int', 'float', 'string', 'boolean',
  'int[]', 'float[]', 'string[]', 'boolean[]',
  'int[][]', 'string[][]', 'any',
]);

const languageId = z.enum(['python', 'javascript', 'typescript', 'cpp']);

const jsonValue: z.ZodType<unknown> = z.lazy(() =>
  z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(jsonValue), z.record(jsonValue)]),
);

export const tagsSchema = z.object({
  topics: z.array(z.enum(TOPICS)).min(1).max(6),
  patterns: z.array(z.enum(PATTERNS)).max(6),
  dataStructures: z.array(z.enum(DATA_STRUCTURES)).max(6),
  complexityTarget: z.string().min(1).max(40),
  skills: z.array(z.enum(SKILLS)).max(6),
  custom: z.array(z.string().min(1).max(40)).max(10),
});

const exampleSchema = z.object({
  input: z.array(jsonValue),
  expected: jsonValue,
  explanation: z.string().optional(),
});

const paramSchema = z.object({
  name: z.string().regex(/^[a-z_][a-zA-Z0-9_]*$/, 'must be a valid identifier'),
  type: valueType,
  description: z.string().optional(),
});

export const signatureSchema = z.object({
  functionName: z.string().regex(/^[a-z_][a-zA-Z0-9_]*$/, 'must be a valid identifier'),
  params: z.array(paramSchema).min(1).max(5),
  returns: z.object({ type: valueType, description: z.string().optional() }),
});

const testCaseSchema = z.object({
  id: z.string().min(1),
  kind: z.enum(['example', 'edge', 'perf']),
  visible: z.boolean(),
  input: z.array(jsonValue),
  expected: jsonValue,
  explanation: z.string().optional(),
  timeoutMs: z.number().int().positive().max(60_000).optional(),
  expectedFromReference: z.boolean().optional(),
});

const compareSchema = z.object({
  mode: z.enum(['exact', 'unordered', 'float']),
  tolerance: z.number().positive().optional(),
});

const promptSchema = z.object({
  markdown: z.string().min(40),
  examples: z.array(exampleSchema).min(1).max(4),
  constraints: z.array(z.string().min(1)).min(1).max(8),
});

/** What the AI must return. No ids, timestamps, or bookkeeping -- we add those. */
export const questionDraftSchema = z.object({
  title: z.string().min(3).max(80),
  slot: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  difficulty: z.enum(['warmup', 'easy', 'medium', 'hard']),
  targetMinutes: z.number().int().min(3).max(40),
  tags: tagsSchema,
  prompt: promptSchema,
  signature: signatureSchema,
  compare: compareSchema,
  tests: z.array(testCaseSchema).min(6).max(40),
  timeoutMs: z.number().int().min(500).max(30_000),
  referenceSolutions: z.record(languageId, z.string().min(10)),
  starterCode: z.record(languageId, z.string()).optional(),
});

export type QuestionDraft = z.infer<typeof questionDraftSchema>;

const provenanceSchema = z.object({
  source: z.enum(['handwritten', 'ai-generated', 'imported']),
  provider: z.enum(['claude-code', 'anthropic-api']).optional(),
  model: z.string().optional(),
  generatedAt: z.string().optional(),
  promptVersion: z.string().optional(),
  webSearchUsed: z.boolean().optional(),
  inspiration: z.array(z.string()).optional(),
  noveltyCheck: z
    .object({ nearestId: z.string().nullable(), similarity: z.number().min(0).max(1) })
    .optional(),
  author: z.string().optional(),
  notes: z.string().optional(),
});

export const questionSchema = questionDraftSchema.extend({
  id: z.string().min(3),
  schemaVersion: z.literal(1),
  status: z.enum(['draft', 'validated', 'retired']),
  provenance: provenanceSchema,
  validation: z.object({
    validatedAt: z.string().optional(),
    languagesVerified: z.array(languageId),
    refSolutionPassesAll: z.boolean(),
    failures: z.array(z.string()).optional(),
  }),
  stats: z.object({
    timesServed: z.number().int().min(0),
    avgPassRate: z.number().min(0).max(1).nullable(),
  }),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/**
 * Structural checks that a per-field schema can't express. Returns human-readable
 * problems; an empty array means the question is internally consistent.
 */
export function checkQuestionConsistency(q: {
  signature: { params: unknown[] };
  tests: { id: string; input: unknown[]; visible: boolean }[];
  prompt: { examples: { input: unknown[] }[] };
  referenceSolutions: Record<string, unknown>;
}): string[] {
  const problems: string[] = [];
  const arity = q.signature.params.length;

  for (const t of q.tests) {
    if (t.input.length !== arity) {
      problems.push(`test "${t.id}" has ${t.input.length} argument(s) but the signature takes ${arity}`);
    }
  }
  for (const [i, ex] of q.prompt.examples.entries()) {
    if (ex.input.length !== arity) {
      problems.push(`example ${i + 1} has ${ex.input.length} argument(s) but the signature takes ${arity}`);
    }
  }

  const ids = q.tests.map((t) => t.id);
  const dupes = ids.filter((id, i) => ids.indexOf(id) !== i);
  if (dupes.length > 0) problems.push(`duplicate test ids: ${[...new Set(dupes)].join(', ')}`);

  if (!q.tests.some((t) => t.visible)) problems.push('at least one test must be visible to the candidate');
  if (!q.tests.some((t) => !t.visible)) problems.push('at least one test must be hidden');
  if (Object.keys(q.referenceSolutions).length === 0) problems.push('at least one reference solution is required');

  return problems;
}

/** Stable, collision-resistant, human-readable id: `q<slot>-<slug>-<hash6>`. */
export function makeQuestionId(title: string, slot: number, salt = ''): string {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const hash = createHash('sha256').update(`${slot}:${title}:${salt}`).digest('hex').slice(0, 6);
  return `q${slot}-${slug}-${hash}`;
}

/** Content hash over the parts that define the problem, for exact-duplicate detection. */
export function questionChecksum(q: Pick<Question, 'prompt' | 'signature' | 'tests'>): string {
  return createHash('sha256')
    .update(JSON.stringify({ p: q.prompt.markdown, s: q.signature, t: q.tests }))
    .digest('hex')
    .slice(0, 16);
}

/**
 * Forgiving tag normalizer for imported/generated questions: anything outside the
 * controlled vocabulary is demoted to `custom` rather than failing the whole import.
 */
export function coerceTags(raw: unknown): QuestionTags {
  const input = (raw ?? {}) as Record<string, unknown>;
  const asArray = (v: unknown): string[] =>
    Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

  const custom = new Set(asArray(input.custom));
  const sift = <T extends string>(values: string[], vocab: readonly T[]): T[] => {
    const kept: T[] = [];
    for (const v of values) {
      const normalized = v.trim().toLowerCase().replace(/[\s_]+/g, '-');
      if ((vocab as readonly string[]).includes(normalized)) kept.push(normalized as T);
      else if (normalized) custom.add(normalized);
    }
    return [...new Set(kept)];
  };

  return {
    topics: sift<Topic>(asArray(input.topics), TOPICS),
    patterns: sift<Pattern>(asArray(input.patterns), PATTERNS),
    dataStructures: sift<DataStructure>(asArray(input.dataStructures), DATA_STRUCTURES),
    complexityTarget: typeof input.complexityTarget === 'string' ? input.complexityTarget : 'unspecified',
    skills: sift<Skill>(asArray(input.skills), SKILLS),
    custom: [...custom].slice(0, 10),
  };
}

/**
 * JSON Schema handed to the model for strict structured output. Descriptions here
 * are load-bearing -- they're the spec the generator actually follows.
 */
export const QUESTION_DRAFT_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'title', 'slot', 'difficulty', 'targetMinutes', 'tags', 'prompt',
    'signature', 'compare', 'tests', 'timeoutMs', 'referenceSolutions',
  ],
  properties: {
    title: { type: 'string', description: 'Short, descriptive, not a LeetCode title verbatim.' },
    slot: {
      type: 'integer', enum: [1, 2, 3, 4],
      description: 'GCA position. 1=warm-up, 2=easy, 3=medium, 4=hard.',
    },
    difficulty: { type: 'string', enum: ['warmup', 'easy', 'medium', 'hard'] },
    targetMinutes: { type: 'integer', minimum: 3, maximum: 40 },
    tags: {
      type: 'object',
      additionalProperties: false,
      required: ['topics', 'patterns', 'dataStructures', 'complexityTarget', 'skills', 'custom'],
      properties: {
        topics: { type: 'array', minItems: 1, maxItems: 6, items: { type: 'string', enum: [...TOPICS] } },
        patterns: { type: 'array', maxItems: 6, items: { type: 'string', enum: [...PATTERNS] } },
        dataStructures: { type: 'array', maxItems: 6, items: { type: 'string', enum: [...DATA_STRUCTURES] } },
        complexityTarget: { type: 'string', description: 'Big-O of the intended solution, e.g. "O(n log n)".' },
        skills: { type: 'array', maxItems: 6, items: { type: 'string', enum: [...SKILLS] } },
        custom: { type: 'array', maxItems: 10, items: { type: 'string' } },
      },
    },
    prompt: {
      type: 'object',
      additionalProperties: false,
      required: ['markdown', 'examples', 'constraints'],
      properties: {
        markdown: {
          type: 'string',
          description:
            'Problem statement in markdown. Self-contained and unambiguous. Do not restate the examples, ' +
            'do not name the algorithm, and do not mention time limits.',
        },
        examples: {
          type: 'array', minItems: 1, maxItems: 4,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['input', 'expected'],
            properties: {
              input: { type: 'array', description: 'Positional arguments matching signature.params.' },
              expected: {},
              explanation: { type: 'string' },
            },
          },
        },
        constraints: {
          type: 'array', minItems: 1, maxItems: 8, items: { type: 'string' },
          description: 'Input bounds, e.g. "1 <= n <= 10^5". Must justify the complexity target.',
        },
      },
    },
    signature: {
      type: 'object',
      additionalProperties: false,
      required: ['functionName', 'params', 'returns'],
      properties: {
        functionName: { type: 'string', description: 'snake_case identifier.' },
        params: {
          type: 'array', minItems: 1, maxItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['name', 'type'],
            properties: {
              name: { type: 'string' },
              type: {
                type: 'string',
                enum: ['int', 'float', 'string', 'boolean', 'int[]', 'float[]', 'string[]', 'boolean[]', 'int[][]', 'string[][]', 'any'],
              },
              description: { type: 'string' },
            },
          },
        },
        returns: {
          type: 'object',
          additionalProperties: false,
          required: ['type'],
          properties: {
            type: {
              type: 'string',
              enum: ['int', 'float', 'string', 'boolean', 'int[]', 'float[]', 'string[]', 'boolean[]', 'int[][]', 'string[][]', 'any'],
            },
            description: { type: 'string' },
          },
        },
      },
    },
    compare: {
      type: 'object',
      additionalProperties: false,
      required: ['mode'],
      properties: {
        mode: {
          type: 'string', enum: ['exact', 'unordered', 'float'],
          description: 'Use "unordered" only when the problem genuinely allows any order.',
        },
        tolerance: { type: 'number', description: 'Required when mode is "float".' },
      },
    },
    tests: {
      type: 'array', minItems: 6, maxItems: 40,
      description:
        'At least one visible and one hidden test. Include edge cases (empty, single element, ' +
        'duplicates, extremes) and at least one "perf" test large enough that a brute-force ' +
        'solution times out but the intended solution does not.',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'visible', 'input', 'expected'],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['example', 'edge', 'perf'] },
          visible: { type: 'boolean', description: 'Visible tests are shown during the exam. Keep most hidden.' },
          input: { type: 'array' },
          expected: {
            description:
              'The correct output. For a large perf test, set expectedFromReference to true and put ' +
              'null here -- mockGCA computes it from your reference solution.',
          },
          explanation: { type: 'string' },
          timeoutMs: { type: 'integer', description: 'Per-test budget. Use ~2000 on perf tests.' },
          expectedFromReference: {
            type: 'boolean',
            description:
              'Set true ONLY on large perf tests whose answer cannot be worked out by hand. ' +
              'Never set it on an example or edge test -- those are what prove your reference ' +
              'solution correct in the first place.',
          },
        },
      },
    },
    timeoutMs: { type: 'integer', minimum: 500, maximum: 30000, description: 'Default per-test budget.' },
    referenceSolutions: {
      type: 'object',
      additionalProperties: false,
      description: 'Correct, idiomatic solutions hitting the complexity target. Python is required.',
      required: ['python'],
      properties: {
        python: { type: 'string' },
        javascript: { type: 'string' },
        typescript: { type: 'string' },
        cpp: { type: 'string' },
      },
    },
    starterCode: {
      type: 'object',
      additionalProperties: false,
      description: 'Optional. Omit to have mockGCA generate stubs from the signature.',
      properties: {
        python: { type: 'string' },
        javascript: { type: 'string' },
        typescript: { type: 'string' },
        cpp: { type: 'string' },
      },
    },
  },
} as const;
