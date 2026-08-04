/**
 * Builds `questions/` from the hand-authored seed definitions.
 *
 * Every question is verified before it is written:
 *   1. the hand-written example/edge tests are run against each reference solution,
 *      which is what proves those solutions correct;
 *   2. only then are `AUTO` expectations (the large perf cases) filled in from the
 *      reference output;
 *   3. the finished record is re-run end to end and validated against the schema.
 *
 * A question that fails any step is not written, and the script exits non-zero.
 *
 * Usage: npm run seed:build
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { formatQuestionJson } from '../src/bank/format.js';
import { checkQuestionConsistency, makeQuestionId, questionSchema } from '../src/bank/schema.js';
import { detectRuntimes } from '../src/exec/languages.js';
import { runTests } from '../src/exec/runner.js';
import { packageRoot } from '../src/paths.js';
import type { LanguageId, Question, TestCase } from '../src/shared/types.js';
import { SEED_QUESTIONS } from './seed/questions.js';
import { AUTO, type AuthoredQuestion } from './seed/types.js';

const OUT_DIR = path.join(packageRoot(), 'questions');
/** Stable timestamp so rebuilding produces byte-identical files. */
const SEED_TIMESTAMP = '2026-01-01T00:00:00.000Z';

function toQuestion(authored: AuthoredQuestion, tests: TestCase[]): Question {
  return {
    id: makeQuestionId(authored.title, authored.slot),
    schemaVersion: 1,
    title: authored.title,
    slot: authored.slot,
    difficulty: authored.difficulty,
    targetMinutes: authored.targetMinutes,
    tags: authored.tags,
    prompt: authored.prompt,
    signature: authored.signature,
    compare: authored.compare,
    tests,
    timeoutMs: authored.timeoutMs,
    referenceSolutions: authored.referenceSolutions,
    ...(authored.starterCode ? { starterCode: authored.starterCode } : {}),
    status: 'validated',
    provenance: {
      source: 'handwritten',
      author: 'mockGCA seed bank',
      ...(authored.notes ? { notes: authored.notes } : {}),
    },
    validation: {
      validatedAt: SEED_TIMESTAMP,
      languagesVerified: [],
      refSolutionPassesAll: true,
    },
    stats: { timesServed: 0, avgPassRate: null },
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  };
}

function stripAuto(authored: AuthoredQuestion): TestCase[] {
  return authored.tests.map((t) => ({
    id: t.id,
    kind: t.kind,
    visible: t.visible,
    input: t.input,
    // A sentinel that no real solution returns, so AUTO tests read as "failed"
    // during the probe run while still reporting their actual value.
    expected: t.expected === AUTO ? '__unfilled__' : t.expected,
    ...(t.timeoutMs ? { timeoutMs: t.timeoutMs } : {}),
  }));
}

async function buildOne(authored: AuthoredQuestion, available: Set<LanguageId>): Promise<Question> {
  const languages = (Object.keys(authored.referenceSolutions) as LanguageId[]).filter((l) => available.has(l));
  if (languages.length === 0) {
    throw new Error(`no runtime available for any reference solution (${authored.title})`);
  }

  const autoIds = new Set(authored.tests.filter((t) => t.expected === AUTO).map((t) => t.id));
  const primary = languages.includes('python') ? 'python' : languages[0]!;

  // --- Pass 1: prove the reference solution on the hand-written tests, and harvest
  //     the actual output of the AUTO tests at the same time.
  const probe = await runTests({
    question: toQuestion(authored, stripAuto(authored)),
    language: primary,
    code: authored.referenceSolutions[primary]!,
    scope: 'all',
    reveal: true,
  });

  if (probe.compileError) {
    throw new Error(`${authored.title}: reference solution (${primary}) failed to load:\n${probe.compileError}`);
  }

  const filled: TestCase[] = [];
  for (const test of authored.tests) {
    const result = probe.results.find((r) => r.testId === test.id);
    if (!result) throw new Error(`${authored.title}: test "${test.id}" produced no result`);

    if (autoIds.has(test.id)) {
      if (result.status !== 'failed') {
        // 'failed' is expected here -- it means the solution ran and returned a value
        // that didn't match the placeholder. Anything else is a genuine problem.
        throw new Error(
          `${authored.title}: AUTO test "${test.id}" ${result.status} instead of returning a value` +
            (result.stderr ? `\n${result.stderr}` : ''),
        );
      }
      filled.push({
        id: test.id,
        kind: test.kind,
        visible: test.visible,
        input: test.input,
        expected: result.actual,
        ...(test.timeoutMs ? { timeoutMs: test.timeoutMs } : {}),
      });
    } else {
      if (result.status !== 'passed') {
        throw new Error(
          `${authored.title}: reference solution (${primary}) ${result.status} on hand-written test "${test.id}"` +
            `\n  expected: ${JSON.stringify(test.expected)}` +
            `\n  actual:   ${JSON.stringify(result.actual)}` +
            (result.stderr ? `\n  ${result.stderr}` : ''),
        );
      }
      filled.push({
        id: test.id,
        kind: test.kind,
        visible: test.visible,
        input: test.input,
        expected: test.expected,
        ...(test.timeoutMs ? { timeoutMs: test.timeoutMs } : {}),
      });
    }
  }

  const question = toQuestion(authored, filled);

  const problems = checkQuestionConsistency(question);
  if (problems.length > 0) throw new Error(`${authored.title}: ${problems.join('; ')}`);

  // --- Pass 2: every reference solution must now pass every test, AUTO ones included.
  const verified: LanguageId[] = [];
  for (const language of languages) {
    const outcome = await runTests({
      question,
      language,
      code: authored.referenceSolutions[language]!,
      scope: 'all',
      reveal: true,
    });
    if (outcome.passRate !== 1) {
      const failures = outcome.results
        .filter((r) => r.status !== 'passed')
        .map((r) => `    ${r.testId}: ${r.status}${r.stderr ? ` — ${r.stderr.split('\n')[0]}` : ''}`)
        .join('\n');
      throw new Error(
        `${authored.title}: reference solution (${language}) passed ${outcome.passed}/${outcome.total}\n${failures}`,
      );
    }
    verified.push(language);
  }

  question.validation.languagesVerified = verified;
  return questionSchema.parse(question) as Question;
}

async function main(): Promise<void> {
  const runtimes = await detectRuntimes();
  const available = new Set(runtimes.keys());
  console.log(`Runtimes: ${[...runtimes].map(([id, r]) => `${id} (${r.version})`).join(', ') || 'none'}\n`);

  await fs.rm(OUT_DIR, { recursive: true, force: true });

  const failures: string[] = [];
  let written = 0;

  for (const authored of SEED_QUESTIONS) {
    try {
      const question = await buildOne(authored, available);
      const dir = path.join(OUT_DIR, `slot-${question.slot}`);
      await fs.mkdir(dir, { recursive: true });
      await fs.writeFile(path.join(dir, `${question.id}.json`), formatQuestionJson(question), 'utf8');
      written++;
      const bytes = (JSON.stringify(question).length / 1024).toFixed(0);
      console.log(
        `  ok  slot ${question.slot}  ${question.title}` +
          `  [${question.tests.length} tests, ${question.validation.languagesVerified.join('+')}, ${bytes}KB]`,
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      failures.push(message);
      console.error(`  FAIL  ${message}\n`);
    }
  }

  console.log(`\n${written}/${SEED_QUESTIONS.length} questions written to ${OUT_DIR}`);
  if (failures.length > 0) {
    console.error(`${failures.length} question(s) failed validation.`);
    process.exit(1);
  }
}

await main();
