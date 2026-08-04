/**
 * The local HTTP API.
 *
 * Everything is scoped to one machine and one user, so there is no auth. The server
 * binds to 127.0.0.1 by default (see cli.ts) precisely because there isn't any.
 *
 * The one security-shaped invariant that does matter: hidden test data must never
 * leave this process while an exam is active. See views.ts.
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { z } from 'zod';
import { QuestionBank } from '../bank/store.js';
import { NotEnoughQuestionsError, generateSeed, selectExamQuestions } from '../bank/select.js';
import { questionSchema } from '../bank/schema.js';
import { validateQuestion } from '../bank/verify.js';
import { availableLanguages, starterCodeFor } from '../exec/languages.js';
import { RuntimeUnavailableError, runTests } from '../exec/runner.js';
import { scoreExam } from '../scoring/score.js';
import { registerStatic } from './static.js';
import { ExamStore } from './examStore.js';
import { remainingMs, toPublicExam, toPublicQuestion } from './views.js';
import { registerGenerateRoutes } from './generateRoutes.js';
import type { AppConfig } from '../config.js';
import type {
  ExamQuestionState,
  ExamSession,
  LanguageId,
  Question,
  Slot,
  TestResult,
} from '../shared/types.js';

const DEFAULT_DURATION_MS = 70 * 60 * 1000;

const languageEnum = z.enum(['python', 'javascript', 'typescript', 'cpp']);
const slotEnum = z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]);

const createExamBody = z.object({
  seed: z.string().min(1).max(64).optional(),
  language: languageEnum.optional(),
  durationMinutes: z.number().int().min(1).max(600).optional(),
  topicsAny: z.array(z.string()).optional(),
  topicsNone: z.array(z.string()).optional(),
  /** Serve the same questions again even if they were seen recently. */
  allowRepeats: z.boolean().optional(),
});

const saveStateBody = z.object({
  slot: slotEnum,
  code: z.string().max(200_000).optional(),
  language: languageEnum.optional(),
  /** Milliseconds to add to this question's focus timer. */
  timeSpentDeltaMs: z.number().int().min(0).max(600_000).optional(),
});

const runBody = z.object({
  slot: slotEnum,
  code: z.string().max(200_000),
  language: languageEnum,
  scope: z.enum(['visible', 'all']),
});

export interface AppContext {
  config: AppConfig;
  bank: QuestionBank;
  exams: ExamStore;
}

export async function buildApp(context: AppContext): Promise<FastifyInstance> {
  const { config, bank, exams } = context;
  const app = Fastify({
    logger: false,
    // Perf test inputs echoed back in a validation request can be large.
    bodyLimit: 32 * 1024 * 1024,
  });

  // Several endpoints (finish, validate) take no body. Fastify's default JSON parser
  // rejects an empty body outright, which is an unhelpful thing to make every client
  // work around, so treat it as `{}`.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const text = typeof body === 'string' ? body.trim() : '';
    if (text === '') return done(null, {});
    try {
      done(null, JSON.parse(text));
    } catch (err) {
      const error = err as Error & { statusCode?: number };
      error.statusCode = 400;
      done(error, undefined);
    }
  });

  const languageIds = async (): Promise<LanguageId[]> => (await availableLanguages()).map((l) => l.id);

  const lookup = (id: string): Question | undefined => bank.get(id);

  /** Loads an exam and expires it if its clock has run out since we last looked. */
  async function loadExam(id: string): Promise<ExamSession | null> {
    const exam = await exams.get(id);
    if (!exam) return null;
    if (exam.status === 'active' && remainingMs(exam) <= 0) {
      exam.status = 'expired';
      exam.endedAt = new Date().toISOString();
      await exams.save(exam);
    }
    return exam;
  }

  function questionState(exam: ExamSession, slot: Slot): ExamQuestionState {
    const state = exam.questions.find((q) => q.slot === slot);
    if (!state) throw new Error(`exam has no question in slot ${slot}`);
    return state;
  }

  // -------------------------------------------------------------------------
  // Meta
  // -------------------------------------------------------------------------

  app.get('/api/health', async () => {
    const languages = await availableLanguages();
    return {
      ok: true,
      version: config.version,
      bankDir: bank.dir,
      dataDir: config.dataDir,
      questionCount: bank.size(),
      countsBySlot: bank.countsBySlot(),
      languages,
      loadWarnings: bank.loadReport.skipped,
    };
  });

  app.get('/api/languages', async () => ({ languages: await availableLanguages() }));

  // -------------------------------------------------------------------------
  // Question bank
  // -------------------------------------------------------------------------

  app.get('/api/bank', async (request) => {
    const query = request.query as Record<string, string | undefined>;
    const list = (value?: string): string[] | undefined =>
      value ? value.split(',').map((v) => v.trim()).filter(Boolean) : undefined;

    const questions = bank.filter({
      ...(list(query.slots) ? { slots: list(query.slots)!.map(Number) as Slot[] } : {}),
      ...(list(query.status) ? { status: list(query.status)! as never } : {}),
      ...(list(query.source) ? { source: list(query.source)! as never } : {}),
      ...(list(query.topicsAny) ? { topicsAny: list(query.topicsAny)! } : {}),
      ...(query.search ? { search: query.search } : {}),
    });

    const index = bank.index();
    const wanted = new Set(questions.map((q) => q.id));
    return {
      questions: index.questions.filter((q) => wanted.has(q.id)),
      total: bank.size(),
      facets: buildFacets(bank.all()),
    };
  });

  app.get('/api/bank/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const question = bank.get(id);
    if (!question) return reply.code(404).send({ error: 'question not found' });
    // The bank browser is an authoring tool, so it sees everything.
    return { question };
  });

  app.patch('/api/bank/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = z.object({ status: z.enum(['draft', 'validated', 'retired']) }).parse(request.body);
    const question = bank.get(id);
    if (!question) return reply.code(404).send({ error: 'question not found' });
    await bank.save({ ...question, status: body.status });
    return { question: bank.get(id) };
  });

  app.delete('/api/bank/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const deleted = await bank.delete(id);
    if (!deleted) return reply.code(404).send({ error: 'question not found' });
    return { ok: true };
  });

  /**
   * Re-runs a question's reference solutions against all of its tests. This is what
   * promotes a draft to `validated`, and it's the only path that executes AI-written
   * code -- the UI shows that code for review first.
   */
  app.post('/api/bank/:id/validate', async (request, reply) => {
    const { id } = request.params as { id: string };
    const question = bank.get(id);
    if (!question) return reply.code(404).send({ error: 'question not found' });

    const result = await validateQuestion(question, await languageIds());
    await bank.save(result.question);
    return { question: result.question, outcomes: result.outcomes };
  });

  app.get('/api/bank/:id/starter', async (request, reply) => {
    const { id } = request.params as { id: string };
    const { language } = request.query as { language?: string };
    const question = bank.get(id);
    if (!question) return reply.code(404).send({ error: 'question not found' });
    const parsed = languageEnum.parse(language);
    return { starter: starterCodeFor(question, parsed) };
  });

  // -------------------------------------------------------------------------
  // Exams
  // -------------------------------------------------------------------------

  app.post('/api/exams', async (request, reply) => {
    const body = createExamBody.parse(request.body ?? {});
    const languages = await languageIds();
    if (languages.length === 0) {
      return reply.code(503).send({ error: 'No supported language runtime was found on this machine.' });
    }

    const defaultLanguage = body.language && languages.includes(body.language) ? body.language : languages[0]!;
    // An explicitly supplied seed is a request for one specific paper, so rotation
    // heuristics are switched off for it.
    const exactSeed = Boolean(body.seed ?? config.seed);
    const seed = body.seed ?? config.seed ?? generateSeed();
    const recentIds = body.allowRepeats ? [] : await exams.recentQuestionIds(5);

    let selection;
    try {
      selection = selectExamQuestions(bank, {
        seed,
        recentIds,
        exactSeed,
        filter: {
          ...(body.topicsAny?.length ? { topicsAny: body.topicsAny } : {}),
          ...(body.topicsNone?.length ? { topicsNone: body.topicsNone } : {}),
        },
      });
    } catch (err) {
      if (err instanceof NotEnoughQuestionsError) {
        return reply.code(409).send({ error: err.message, emptySlots: err.emptySlots });
      }
      throw err;
    }

    const now = new Date().toISOString();
    const exam: ExamSession = {
      id: exams.newId(),
      createdAt: now,
      startedAt: now,
      status: 'active',
      durationMs: (body.durationMinutes ?? config.durationMinutes ?? 70) * 60 * 1000,
      seed,
      defaultLanguage,
      questions: selection.questions.map((question) => ({
        slot: question.slot,
        questionId: question.id,
        language: defaultLanguage,
        code: starterCodeFor(question, defaultLanguage),
        submissions: [],
        timeSpentMs: 0,
      })),
    };

    await exams.save(exam);
    return {
      exam: toPublicExam(exam, lookup, languages),
      relaxations: selection.relaxations,
    };
  });

  app.get('/api/exams', async () => ({ exams: await exams.list(50) }));

  app.get('/api/exams/:id', async (request, reply) => {
    const { id } = request.params as { id: string };
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });
    return { exam: toPublicExam(exam, lookup, await languageIds()) };
  });

  /** Autosave: editor buffer, language choice, and per-question focus time. */
  app.patch('/api/exams/:id/state', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = saveStateBody.parse(request.body);
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });
    if (exam.status !== 'active') return reply.code(409).send({ error: 'this exam has already ended' });

    const state = questionState(exam, body.slot);
    if (body.code !== undefined) state.code = body.code;
    if (body.language !== undefined) state.language = body.language;
    if (body.timeSpentDeltaMs) state.timeSpentMs += body.timeSpentDeltaMs;

    await exams.save(exam);
    return { ok: true, remainingMs: remainingMs(exam) };
  });

  /** Run against visible tests only -- the "Run" button. */
  app.post('/api/exams/:id/run', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = runBody.parse(request.body);
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });
    if (exam.status !== 'active') return reply.code(409).send({ error: 'this exam has already ended' });

    const state = questionState(exam, body.slot);
    const question = bank.get(state.questionId);
    if (!question) return reply.code(404).send({ error: 'question not found' });

    state.code = body.code;
    state.language = body.language;
    await exams.save(exam);

    try {
      const outcome = await runTests({
        question,
        language: body.language,
        code: body.code,
        scope: body.scope === 'all' ? 'all' : 'visible',
      });
      return { outcome, remainingMs: remainingMs(exam) };
    } catch (err) {
      if (err instanceof RuntimeUnavailableError) return reply.code(503).send({ error: err.message });
      throw err;
    }
  });

  /** Submit: runs every test and records the attempt. The best one scores. */
  app.post('/api/exams/:id/submit', async (request, reply) => {
    const { id } = request.params as { id: string };
    const body = runBody.omit({ scope: true }).parse(request.body);
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });
    if (exam.status !== 'active') return reply.code(409).send({ error: 'this exam has already ended' });

    const state = questionState(exam, body.slot);
    const question = bank.get(state.questionId);
    if (!question) return reply.code(404).send({ error: 'question not found' });

    state.code = body.code;
    state.language = body.language;

    try {
      const outcome = await runTests({ question, language: body.language, code: body.code, scope: 'all' });
      state.submissions.push({
        at: new Date().toISOString(),
        language: body.language,
        code: body.code,
        passed: outcome.passed,
        total: outcome.total,
        passRate: outcome.passRate,
        results: outcome.results,
      });
      await exams.save(exam);

      // Hidden results are summarized, not revealed, until the exam is over.
      return {
        outcome: {
          ...outcome,
          results: outcome.results.map((r) =>
            r.visible ? r : ({ ...r, input: undefined, expected: undefined, actual: undefined } as TestResult),
          ),
        },
        bestPassRate: state.submissions.reduce((best, s) => Math.max(best, s.passRate), 0),
        remainingMs: remainingMs(exam),
      };
    } catch (err) {
      if (err instanceof RuntimeUnavailableError) return reply.code(503).send({ error: err.message });
      throw err;
    }
  });

  app.post('/api/exams/:id/finish', async (request, reply) => {
    const { id } = request.params as { id: string };
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });

    if (exam.status === 'active') {
      exam.status = 'finished';
      exam.endedAt = new Date().toISOString();
      await exams.save(exam);

      // Fold this attempt into each question's rolling stats.
      for (const state of exam.questions) {
        const best = state.submissions.reduce<number | null>(
          (acc, s) => (acc === null ? s.passRate : Math.max(acc, s.passRate)),
          null,
        );
        await bank.recordServed(state.questionId, best);
      }
    }

    return { report: buildReport(exam) };
  });

  /** Full report, hidden tests included -- only ever for a finished exam. */
  app.get('/api/exams/:id/report', async (request, reply) => {
    const { id } = request.params as { id: string };
    const exam = await loadExam(id);
    if (!exam) return reply.code(404).send({ error: 'exam not found' });
    if (exam.status === 'active') return reply.code(409).send({ error: 'this exam is still in progress' });
    return { report: buildReport(exam) };
  });

  app.delete('/api/exams/:id', async (request) => {
    const { id } = request.params as { id: string };
    await exams.delete(id);
    return { ok: true };
  });

  function buildReport(exam: ExamSession) {
    const report = scoreExam({ questions: exam.questions, lookup });
    return {
      ...report,
      examId: exam.id,
      seed: exam.seed,
      startedAt: exam.startedAt,
      endedAt: exam.endedAt,
      status: exam.status,
      durationMs: exam.durationMs,
      /** Per-question detail with hidden tests unsealed, plus the reference solutions. */
      details: exam.questions.map((state) => {
        const question = bank.get(state.questionId);
        const best = state.submissions.reduce<(typeof state.submissions)[number] | null>(
          (acc, s) => (acc === null || s.passRate >= acc.passRate ? s : acc),
          null,
        );
        return {
          slot: state.slot,
          questionId: state.questionId,
          title: question?.title ?? state.questionId,
          topics: question?.tags.topics ?? [],
          complexityTarget: question?.tags.complexityTarget ?? '',
          language: state.language,
          code: state.code,
          submissions: state.submissions.length,
          results: (best?.results ?? []).map((r) => ({
            ...r,
            // Now that it's over, show what the hidden tests actually were.
            ...(question ? revealTest(question, r) : {}),
          })),
          referenceSolutions: question?.referenceSolutions ?? {},
        };
      }),
    };
  }

  await registerGenerateRoutes(app, context);
  await registerStatic(app, config.webDir);

  app.setErrorHandler((error, _request, reply) => {
    if (error instanceof z.ZodError) {
      return reply.code(400).send({ error: 'invalid request', details: error.issues });
    }
    app.log.error(error);
    const detail = error instanceof Error ? error.message : String(error);
    return reply.code(500).send({ error: detail || 'internal error' });
  });

  return app;
}

/** Fills in the input/expected a hidden test withheld during the exam. */
function revealTest(question: Question, result: TestResult): Partial<TestResult> {
  const test = question.tests.find((t) => t.id === result.testId);
  if (!test) return {};
  return { input: test.input, expected: test.expected };
}

/** Tag counts for the bank browser's filter sidebar. */
function buildFacets(questions: Question[]) {
  const count = (values: string[], into: Map<string, number>) => {
    for (const value of values) into.set(value, (into.get(value) ?? 0) + 1);
  };
  const topics = new Map<string, number>();
  const patterns = new Map<string, number>();
  const sources = new Map<string, number>();
  const statuses = new Map<string, number>();

  for (const q of questions) {
    count(q.tags.topics, topics);
    count(q.tags.patterns, patterns);
    count([q.provenance.source], sources);
    count([q.status], statuses);
  }

  const toSorted = (map: Map<string, number>) =>
    [...map.entries()].map(([value, count]) => ({ value, count })).sort((a, b) => b.count - a.count);

  return {
    topics: toSorted(topics),
    patterns: toSorted(patterns),
    sources: toSorted(sources),
    statuses: toSorted(statuses),
  };
}

export { questionSchema, validateQuestion, DEFAULT_DURATION_MS };
