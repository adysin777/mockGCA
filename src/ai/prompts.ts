/**
 * Prompts for question generation.
 *
 * Bump PROMPT_VERSION when these change materially -- it's recorded on every generated
 * question's provenance, so a revision that turns out to produce weak questions can be
 * found and retired later.
 */
import { SLOT_PROFILE, type Question, type Slot } from '../shared/types.js';

export const PROMPT_VERSION = 'gen-v1';

export const SYSTEM_PROMPT = `You are an expert problem setter for the CodeSignal General Coding Assessment (GCA), the timed pre-screen used by companies including Anthropic.

THE FORMAT YOU ARE WRITING FOR
The GCA is 70 minutes and 4 questions, all visible from the start. Difficulty climbs:
  Slot 1 — warm-up. One or two loops, light string or array work. 5-10 minutes.
  Slot 2 — straightforward. Hash maps, counting, sorting. ~15 minutes.
  Slot 3 — medium. Binary search, BFS/DFS, two pointers, basic DP. ~22 minutes.
  Slot 4 — hard. Advanced DP, graphs, or a non-obvious optimization. ~25 minutes.
Candidates are scored on the fraction of test cases they pass, so tests carry the whole signal.

WHAT MAKES A GOOD QUESTION
- Self-contained and unambiguous. A competent engineer must reach exactly one reading of the spec. Ambiguity is the single most common failure in generated problems: pin down ties, empty inputs, and boundary behaviour explicitly.
- Framed in production terms — logs, orders, shards, deployments, sensors — rather than "given an array of integers". This matches the GCA's house style and makes the problem read as work, not as a puzzle.
- Solvable by one pure function with a fixed signature. No I/O, no interactive input, no classes to implement, no global state.
- Deterministic. One input, exactly one correct output. If several outputs would be acceptable, either impose a tie-break rule in the statement or set compare.mode to "unordered".
- Standard library only. No numpy, no third-party packages.
- Not a well-known problem restated. Do not reproduce a famous LeetCode problem with the nouns swapped; change the actual structure of what is being asked.

THE STATEMENT
- Do not name the algorithm or data structure the solution needs. "Use a monotonic deque" gives the answer away.
- Do not restate the examples inside the markdown; they are provided separately.
- State the constraints as bounds (e.g. "1 <= n <= 10^5"). The bounds must justify the complexity target: if you ask for O(n log n), the bounds have to make O(n^2) infeasible.
- For slots 3 and 4, hint at the efficiency requirement in prose ("the input can be large, so rescanning each window will be too slow") without naming the technique.

THE TESTS — the most important part
- 8 to 20 tests. Exactly 2 or 3 visible (the candidate sees these while working); every other test hidden.
- Cover the edges deliberately: empty input, a single element, all-identical elements, negative values, the smallest and largest legal sizes, and any tie-break the statement defines.
- Include at least one "perf" test that a brute-force solution cannot pass. Size it so the intended solution finishes comfortably while a naive one does not: 2000-5000 elements with timeoutMs around 2000 is usually the right shape (an O(n^2) pass over 5000 elements is far too slow in Python; O(n log n) is instant).
- For any test whose expected output you cannot compute by hand — which is every large perf test — set "expectedFromReference": true and put null in "expected". mockGCA computes it by running your reference solution, but only after your hand-computed tests have proven that solution correct. Never set that flag on an example or edge test: those are the proof.
- Every hand-written expected value must be right. Work each one through step by step before you write it down. A wrong expected value is worse than a missing test.

THE REFERENCE SOLUTION
- Python is required; add JavaScript when you are confident it is correct.
- It must be genuinely correct, hit the stated complexity target, and handle every edge case your tests cover.
- Define exactly the function named in the signature, at module level. No wrapping class, no extra entry point.
- Parameters arrive as plain JSON values: lists, strings, numbers, booleans.

Return only the JSON object. It is validated against the schema and then executed, so precision matters more than polish.`;

export interface DraftPromptInput {
  slot: Slot;
  topicsEmphasize?: string[];
  topicsAvoid?: string[];
  /** Titles and topics already in the bank, so the model doesn't retread them. */
  existing: { title: string; topics: string[] }[];
  /** A real question from the bank, to convey house style. */
  example?: Question;
  allowWebSearch?: boolean;
}

export function buildDraftPrompt(input: DraftPromptInput): string {
  const profile = SLOT_PROFILE[input.slot];
  const parts: string[] = [];

  parts.push(
    `Write ONE new question for slot ${input.slot} of a mock General Coding Assessment.`,
    '',
    `Slot ${input.slot} is the "${profile.difficulty}" position: ${profile.blurb}`,
    `Aim for roughly ${profile.targetMinutes} minutes of work for a competent candidate.`,
    `Set "slot" to ${input.slot} and "difficulty" to "${profile.difficulty}".`,
  );

  if (input.topicsEmphasize?.length) {
    parts.push('', `Build it around: ${input.topicsEmphasize.join(', ')}.`);
  }
  if (input.topicsAvoid?.length) {
    parts.push(`Avoid these topics entirely: ${input.topicsAvoid.join(', ')}.`);
  }

  if (input.existing.length > 0) {
    parts.push(
      '',
      'The bank already contains the questions below. Yours must be substantially different from every one of them — a different task, not the same task reworded:',
      ...input.existing.slice(0, 40).map((q) => `  - ${q.title} [${q.topics.join(', ')}]`),
    );
  }

  if (input.example) {
    parts.push(
      '',
      'For house style and structure, here is an existing question from this bank (its large tests have been trimmed):',
      '```json',
      JSON.stringify(compactExample(input.example), null, 2),
      '```',
    );
  }

  if (input.allowWebSearch) {
    parts.push(
      '',
      'You may search the web first to ground the question in what GCA-style assessments actually ask in 2026. Do not copy any problem you find verbatim — use it only to calibrate difficulty and framing.',
    );
  }

  parts.push(
    '',
    'Work through each hand-written expected value carefully before writing it. Then return the JSON object.',
  );

  return parts.join('\n');
}

export function buildRepairPrompt(draft: unknown, failures: string[]): string {
  return [
    'The question you produced failed validation. mockGCA ran your reference solution against your own tests, and these problems came back:',
    '',
    ...failures.map((f) => `  - ${f}`),
    '',
    'Diagnose the cause before you rewrite. Usually it is one of:',
    '  - an expected value you worked out incorrectly (fix the expected value, not the solution);',
    '  - a reference solution that mishandles an edge case (fix the solution);',
    '  - a statement that does not actually specify the behaviour the tests assume (fix the statement AND the tests);',
    '  - a perf test whose time limit is too tight for the intended solution (raise timeoutMs or shrink the input).',
    '',
    'Return the complete corrected question as a single JSON object in the same schema. Include every field again, not just the parts you changed.',
    '',
    'Here is what you produced:',
    '```json',
    JSON.stringify(draft),
    '```',
  ].join('\n');
}

/** Trims an example down to something worth spending tokens on. */
function compactExample(question: Question): unknown {
  return {
    title: question.title,
    slot: question.slot,
    difficulty: question.difficulty,
    targetMinutes: question.targetMinutes,
    tags: question.tags,
    prompt: question.prompt,
    signature: question.signature,
    compare: question.compare,
    timeoutMs: question.timeoutMs,
    tests: question.tests
      .filter((t) => JSON.stringify(t.input).length < 200)
      .slice(0, 5)
      .map((t) => ({ id: t.id, kind: t.kind, visible: t.visible, input: t.input, expected: t.expected })),
    referenceSolutions: { python: question.referenceSolutions.python },
  };
}
