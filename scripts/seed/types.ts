/** Authoring types for the hand-written seed bank. Dev-only; not shipped. */
import type {
  CompareOptions,
  Difficulty,
  LanguageId,
  QuestionPrompt,
  QuestionSignature,
  QuestionTags,
  Slot,
  TestKind,
} from '../../src/shared/types.js';

/**
 * Placeholder for an expected value the builder should compute by running the
 * reference solution. Only appropriate for `perf` tests whose expected output is too
 * large to write by hand -- the hand-written tests are what prove the reference
 * solution correct in the first place.
 */
export const AUTO = '__MOCKGCA_AUTO__' as const;

export interface AuthoredTest {
  id: string;
  kind: TestKind;
  visible: boolean;
  input: unknown[];
  expected: unknown | typeof AUTO;
  timeoutMs?: number;
}

export interface AuthoredQuestion {
  title: string;
  slot: Slot;
  difficulty: Difficulty;
  targetMinutes: number;
  tags: QuestionTags;
  prompt: QuestionPrompt;
  signature: QuestionSignature;
  compare: CompareOptions;
  timeoutMs: number;
  tests: AuthoredTest[];
  referenceSolutions: Partial<Record<LanguageId, string>>;
  starterCode?: Partial<Record<LanguageId, string>>;
  notes?: string;
}
