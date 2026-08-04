/**
 * Verification: does a question actually hold together?
 *
 * This is the gate every question passes before it can be served, whether it was
 * hand-written or generated. Two operations:
 *
 *   `fillReferenceExpectations` — computes the expected output of large perf tests
 *     from the reference solution, but only after the hand-computed tests have proven
 *     that solution correct. The ordering is the whole point: a reference solution
 *     that fails a hand-written test never gets to define anything.
 *
 *   `validateQuestion` — runs every reference solution against every test. A question
 *     is only `validated` when all of them pass.
 */
import { runTests } from '../exec/runner.js';
import type { LanguageId, Question, TestCase } from '../shared/types.js';
import { checkQuestionConsistency } from './schema.js';

/** No real solution returns this, so an unfilled test reads as `failed`, not `passed`. */
const PLACEHOLDER = '__mockgca_unfilled__';

export interface ValidationOutcome {
  question: Question;
  outcomes: Record<string, { passed: number; total: number; error?: string }>;
  failures: string[];
}

/**
 * Fills in `expectedFromReference` tests. Returns the question unchanged when there
 * are none.
 */
export async function fillReferenceExpectations(
  question: Question,
  availableLanguageIds: LanguageId[],
): Promise<{ question: Question; failures: string[] }> {
  const auto = question.tests.filter((t) => t.expectedFromReference);
  if (auto.length === 0) return { question, failures: [] };

  const languages = referenceLanguages(question, availableLanguageIds);
  if (languages.length === 0) {
    return {
      question,
      failures: ['No runtime is available to compute the expected output of the performance tests.'],
    };
  }
  const primary = languages.includes('python') ? 'python' : languages[0]!;

  const probe = await runTests({
    question: { ...question, tests: question.tests.map(withPlaceholder) },
    language: primary,
    code: question.referenceSolutions[primary]!,
    scope: 'all',
    reveal: true,
  });

  if (probe.compileError) {
    return { question, failures: [`reference solution (${primary}) failed to load: ${probe.compileError}`] };
  }

  const failures: string[] = [];
  const filled: TestCase[] = [];

  for (const test of question.tests) {
    const result = probe.results.find((r) => r.testId === test.id);

    if (!test.expectedFromReference) {
      // A hand-computed test that the reference solution gets wrong invalidates
      // everything downstream, so refuse to fill anything.
      if (result && result.status !== 'passed') {
        failures.push(
          `reference solution (${primary}) ${result.status} on test "${test.id}", ` +
            'so the performance-test expectations were not computed',
        );
      }
      filled.push(test);
      continue;
    }

    if (!result || result.status !== 'failed') {
      failures.push(
        `could not compute the expected output for test "${test.id}"` +
          (result ? ` (${result.status}${result.stderr ? `: ${result.stderr.split('\n')[0]}` : ''})` : ''),
      );
      filled.push(test);
      continue;
    }

    const { expectedFromReference: _drop, ...rest } = test;
    filled.push({ ...rest, expected: result.actual });
  }

  if (failures.length > 0) return { question, failures };
  return { question: { ...question, tests: filled }, failures: [] };
}

function withPlaceholder(test: TestCase): TestCase {
  return test.expectedFromReference ? { ...test, expected: PLACEHOLDER } : test;
}

function referenceLanguages(question: Question, available: LanguageId[]): LanguageId[] {
  return (Object.keys(question.referenceSolutions) as LanguageId[]).filter((l) => available.includes(l));
}

/**
 * Runs every reference solution a question ships against every one of its tests, and
 * returns the question with its `status` and `validation` block updated.
 */
export async function validateQuestion(
  question: Question,
  availableLanguageIds: LanguageId[],
): Promise<ValidationOutcome> {
  const failures: string[] = [...checkQuestionConsistency(question)];
  const outcomes: Record<string, { passed: number; total: number; error?: string }> = {};
  const verified: LanguageId[] = [];

  const unfilled = question.tests.filter((t) => t.expectedFromReference);
  if (unfilled.length > 0) {
    failures.push(`test(s) ${unfilled.map((t) => t.id).join(', ')} still need their expected output computed`);
  }

  const languages = referenceLanguages(question, availableLanguageIds);
  if (languages.length === 0) {
    failures.push("No runtime is available for any of this question's reference solutions.");
  }

  for (const language of languages) {
    try {
      const outcome = await runTests({
        question,
        language,
        code: question.referenceSolutions[language]!,
        scope: 'all',
        reveal: true,
      });
      outcomes[language] = {
        passed: outcome.passed,
        total: outcome.total,
        ...(outcome.compileError ? { error: outcome.compileError } : {}),
      };

      if (outcome.passRate === 1) {
        verified.push(language);
      } else {
        const failed = outcome.results.filter((r) => r.status !== 'passed');
        failures.push(
          `${language}: reference solution passed ${outcome.passed}/${outcome.total} ` +
            `(failing: ${failed
              .slice(0, 5)
              .map((r) => `${r.testId}=${r.status}`)
              .join(', ')})`,
        );
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      outcomes[language] = { passed: 0, total: question.tests.length, error: message };
      failures.push(`${language}: ${message}`);
    }
  }

  const passesAll = failures.length === 0 && verified.length > 0;

  return {
    question: {
      ...question,
      status: passesAll ? 'validated' : 'draft',
      validation: {
        validatedAt: new Date().toISOString(),
        languagesVerified: verified,
        refSolutionPassesAll: passesAll,
        ...(failures.length > 0 ? { failures } : {}),
      },
    },
    outcomes,
    failures,
  };
}
