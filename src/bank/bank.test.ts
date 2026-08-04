/**
 * Integrity checks on the question bank that actually ships.
 *
 * If a seed question's reference solution stops agreeing with its own tests, every
 * exam drawn from it is wrong — so this runs the real solutions against the real
 * tests, exactly as validation would.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { questionSchema, checkQuestionConsistency } from './schema.js';
import { validateQuestion } from './verify.js';
import { detectRuntimes } from '../exec/languages.js';
import { seedQuestionsDir } from '../paths.js';
import { SLOTS, type Question } from '../shared/types.js';

async function loadSeedQuestions(): Promise<Question[]> {
  const dir = seedQuestionsDir();
  const questions: Question[] = [];
  for (const slot of SLOTS) {
    const slotDir = path.join(dir, `slot-${slot}`);
    let files: string[];
    try {
      files = await fs.readdir(slotDir);
    } catch {
      continue;
    }
    for (const file of files.filter((f) => f.endsWith('.json'))) {
      questions.push(JSON.parse(await fs.readFile(path.join(slotDir, file), 'utf8')) as Question);
    }
  }
  return questions;
}

const seeds = await loadSeedQuestions();
const languages = [...(await detectRuntimes()).keys()];

describe('shipped question bank', () => {
  it('has at least one question in every slot, or no exam can be drawn', () => {
    for (const slot of SLOTS) {
      expect(seeds.filter((q) => q.slot === slot && q.status === 'validated').length).toBeGreaterThan(0);
    }
  });

  it('validates against the schema', () => {
    for (const question of seeds) {
      const result = questionSchema.safeParse(question);
      expect(result.success, `${question.id}: ${result.error?.issues[0]?.message}`).toBe(true);
    }
  });

  it('is internally consistent', () => {
    for (const question of seeds) {
      expect(checkQuestionConsistency(question), question.id).toEqual([]);
    }
  });

  it('stores no unfilled placeholder expectations', () => {
    for (const question of seeds) {
      const unfilled = question.tests.filter((t) => t.expectedFromReference);
      expect(unfilled.map((t) => t.id), question.id).toEqual([]);
    }
  });

  it('has a file name matching each question id', async () => {
    for (const question of seeds) {
      const file = path.join(seedQuestionsDir(), `slot-${question.slot}`, `${question.id}.json`);
      await expect(fs.access(file)).resolves.toBeUndefined();
    }
  });

  // The slow one: actually execute every reference solution against every test.
  it.each(seeds.map((q) => [q.id, q] as const))(
    'reference solutions for %s pass every test',
    async (_id, question) => {
      const result = await validateQuestion(question, languages);
      expect(result.failures).toEqual([]);
      expect(result.question.status).toBe('validated');
      expect(result.question.validation.languagesVerified.length).toBeGreaterThan(0);
    },
    120_000,
  );
});
