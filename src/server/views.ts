/**
 * Serializers for anything the browser is allowed to see.
 *
 * The exam UI must never receive hidden tests -- otherwise the answers are one
 * devtools request away. Hidden data is only unsealed once an exam is finished, via
 * `revealedResults`.
 */
import type {
  ExamSession,
  LanguageId,
  Question,
  QuestionExample,
  QuestionSignature,
  Slot,
  Submission,
} from '../shared/types.js';
import { starterCodeFor } from '../exec/languages.js';

export interface PublicQuestion {
  id: string;
  title: string;
  slot: Slot;
  difficulty: string;
  targetMinutes: number;
  topics: string[];
  complexityTarget: string;
  markdown: string;
  examples: QuestionExample[];
  constraints: string[];
  signature: QuestionSignature;
  /** Only the tests marked visible; hidden ones are represented by a count. */
  visibleTests: { id: string; input: unknown[]; expected: unknown; explanation?: string }[];
  hiddenTestCount: number;
  totalTests: number;
  timeoutMs: number;
  /** Ready-made stubs per available language, so switching language is instant. */
  starters: Partial<Record<LanguageId, string>>;
}

export function toPublicQuestion(question: Question, languages: LanguageId[]): PublicQuestion {
  const starters: Partial<Record<LanguageId, string>> = {};
  for (const language of languages) {
    starters[language] = starterCodeFor(question, language);
  }

  const visible = question.tests.filter((t) => t.visible);

  return {
    id: question.id,
    title: question.title,
    slot: question.slot,
    difficulty: question.difficulty,
    targetMinutes: question.targetMinutes,
    topics: question.tags.topics,
    complexityTarget: question.tags.complexityTarget,
    markdown: question.prompt.markdown,
    examples: question.prompt.examples,
    constraints: question.prompt.constraints,
    signature: question.signature,
    visibleTests: visible.map((t) => ({
      id: t.id,
      input: t.input,
      expected: t.expected,
      ...(t.explanation ? { explanation: t.explanation } : {}),
    })),
    hiddenTestCount: question.tests.length - visible.length,
    totalTests: question.tests.length,
    timeoutMs: question.timeoutMs,
    starters,
  };
}

/** A submission stripped of hidden-test detail, for the live exam view. */
function toPublicSubmission(submission: Submission): Omit<Submission, 'results' | 'code'> & {
  results: Submission['results'];
} {
  return {
    at: submission.at,
    language: submission.language,
    passed: submission.passed,
    total: submission.total,
    passRate: submission.passRate,
    results: submission.results.map((r) => ({
      testId: r.testId,
      kind: r.kind,
      visible: r.visible,
      status: r.status,
      durationMs: r.durationMs,
      // Inputs/expected are only present on visible tests at this stage anyway.
      ...(r.visible ? { input: r.input, expected: r.expected, actual: r.actual } : {}),
      ...(r.visible && r.stderr ? { stderr: r.stderr } : {}),
    })),
  };
}

export interface PublicExam {
  id: string;
  startedAt: string;
  endedAt?: string;
  status: ExamSession['status'];
  durationMs: number;
  /** Server-authoritative time left, so a page reload can't extend the clock. */
  remainingMs: number;
  seed: string;
  defaultLanguage: LanguageId;
  questions: {
    slot: Slot;
    question: PublicQuestion;
    language: LanguageId;
    code: string;
    timeSpentMs: number;
    submissions: ReturnType<typeof toPublicSubmission>[];
    bestPassRate: number;
  }[];
}

export function remainingMs(exam: ExamSession): number {
  if (exam.status !== 'active') return 0;
  const elapsed = Date.now() - new Date(exam.startedAt).getTime();
  return Math.max(0, exam.durationMs - elapsed);
}

export function toPublicExam(
  exam: ExamSession,
  lookup: (id: string) => Question | undefined,
  languages: LanguageId[],
): PublicExam {
  return {
    id: exam.id,
    startedAt: exam.startedAt,
    ...(exam.endedAt ? { endedAt: exam.endedAt } : {}),
    status: exam.status,
    durationMs: exam.durationMs,
    remainingMs: remainingMs(exam),
    seed: exam.seed,
    defaultLanguage: exam.defaultLanguage,
    questions: exam.questions.map((state) => {
      const question = lookup(state.questionId);
      if (!question) throw new Error(`exam references a missing question: ${state.questionId}`);
      return {
        slot: state.slot,
        question: toPublicQuestion(question, languages),
        language: state.language,
        code: state.code,
        timeSpentMs: state.timeSpentMs,
        submissions: state.submissions.map(toPublicSubmission),
        bestPassRate: state.submissions.reduce((best, s) => Math.max(best, s.passRate), 0),
      };
    }),
  };
}
