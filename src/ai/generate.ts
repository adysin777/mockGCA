/**
 * The generation pipeline: find → draft → verify → save.
 *
 * Verification is the part that matters. A model can write a plausible-looking
 * question whose reference solution disagrees with its own test cases, and a bank full
 * of those is worse than an empty one. So nothing is marked `validated` until its
 * reference solution has actually been executed against every one of its tests on this
 * machine. Anything that fails is still saved -- as a `draft`, with the failures
 * attached -- so it can be inspected or repaired rather than silently lost.
 *
 * Progress is yielded as events so the UI can show each stage live over SSE.
 */
import { formatQuestionJson } from '../bank/format.js';
import { QUESTION_DRAFT_JSON_SCHEMA, coerceTags, makeQuestionId, questionDraftSchema } from '../bank/schema.js';
import type { QuestionBank } from '../bank/store.js';
import { fillReferenceExpectations, validateQuestion } from '../bank/verify.js';
import type { LanguageId, Question, Slot } from '../shared/types.js';
import { PROMPT_VERSION, SYSTEM_PROMPT, buildDraftPrompt, buildRepairPrompt } from './prompts.js';
import type { AIProvider } from './provider.js';

/** Above this statement similarity, the question is saved as a draft for review. */
const NOVELTY_REJECT_THRESHOLD = 0.7;

export interface GenerateOptions {
  count: number;
  /** Slots to fill, cycled if fewer than `count`. */
  slots: Slot[];
  topicsEmphasize?: string[];
  topicsAvoid?: string[];
  allowWebSearch?: boolean;
  signal?: AbortSignal;
}

export type GenerateEvent =
  | { type: 'start'; total: number; provider: string; model: string }
  | { type: 'stage'; index: number; total: number; slot: Slot; stage: string; message: string }
  | {
      type: 'question';
      index: number;
      id: string;
      title: string;
      slot: Slot;
      status: Question['status'];
      failures: string[];
      similarity: number;
    }
  | { type: 'failed'; index: number; slot: Slot; message: string }
  | { type: 'done'; validated: number; drafts: number; failed: number };

export async function* generateQuestions(
  bank: QuestionBank,
  provider: AIProvider,
  availableLanguages: LanguageId[],
  options: GenerateOptions,
): AsyncGenerator<GenerateEvent> {
  const total = Math.max(1, Math.min(options.count, 20));
  const slots = options.slots.length > 0 ? options.slots : ([1, 2, 3, 4] as Slot[]);

  yield { type: 'start', total, provider: provider.label, model: provider.model };

  let validated = 0;
  let drafts = 0;
  let failed = 0;

  for (let index = 0; index < total; index++) {
    if (options.signal?.aborted) break;
    const slot = slots[index % slots.length]!;

    const emit = (stage: string, message: string): GenerateEvent => ({
      type: 'stage',
      index,
      total,
      slot,
      stage,
      message,
    });

    try {
      yield emit('drafting', `Asking ${provider.label} for a slot ${slot} question…`);

      const prompt = buildDraftPrompt({
        slot,
        ...(options.topicsEmphasize?.length ? { topicsEmphasize: options.topicsEmphasize } : {}),
        ...(options.topicsAvoid?.length ? { topicsAvoid: options.topicsAvoid } : {}),
        existing: bank.all().map((q) => ({ title: q.title, topics: q.tags.topics })),
        ...(pickExample(bank, slot) ? { example: pickExample(bank, slot)! } : {}),
        ...(options.allowWebSearch ? { allowWebSearch: true } : {}),
      });

      const completion = await provider.complete({
        system: SYSTEM_PROMPT,
        prompt,
        schema: QUESTION_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>,
        ...(options.allowWebSearch ? { allowWebSearch: true } : {}),
        ...(options.signal ? { signal: options.signal } : {}),
      });

      let question = await toQuestion(completion.data, provider, completion.webSearchUsed);

      yield emit('verifying', `Running the reference solution for "${question.title}"…`);
      let { question: verified, failures } = await verify(question, availableLanguages);

      // One repair round. Most failures are a single miscomputed expected value,
      // which the model fixes reliably when shown exactly what went wrong.
      if (failures.length > 0 && !options.signal?.aborted) {
        yield emit('repairing', `${failures.length} problem(s) found — asking for a correction…`);

        try {
          const repair = await provider.complete({
            system: SYSTEM_PROMPT,
            prompt: buildRepairPrompt(completion.data, failures),
            schema: QUESTION_DRAFT_JSON_SCHEMA as unknown as Record<string, unknown>,
            ...(options.signal ? { signal: options.signal } : {}),
          });

          const repaired = await toQuestion(repair.data, provider, completion.webSearchUsed, question.id);
          yield emit('verifying', `Re-checking the corrected "${repaired.title}"…`);
          const second = await verify(repaired, availableLanguages);

          // Keep the repair only if it actually helped.
          if (second.failures.length < failures.length) {
            verified = second.question;
            failures = second.failures;
          }
        } catch (err) {
          failures = [...failures, `repair attempt failed: ${message(err)}`];
        }
      }

      // Novelty is advisory: too-similar questions are kept as drafts, not discarded,
      // so the user decides rather than silently losing work.
      const nearest = bank.nearest(`${verified.title} ${verified.prompt.markdown}`);
      const similarity = nearest?.similarity ?? 0;
      verified.provenance.noveltyCheck = { nearestId: nearest?.id ?? null, similarity };

      if (similarity >= NOVELTY_REJECT_THRESHOLD) {
        verified.status = 'draft';
        verified.validation.failures = [
          ...(verified.validation.failures ?? []),
          `too similar to an existing question (${nearest?.id}, ${(similarity * 100).toFixed(0)}% overlap)`,
        ];
      }

      await bank.save(verified);

      if (verified.status === 'validated') validated++;
      else drafts++;

      yield {
        type: 'question',
        index,
        id: verified.id,
        title: verified.title,
        slot: verified.slot,
        status: verified.status,
        failures: verified.validation.failures ?? [],
        similarity,
      };
    } catch (err) {
      failed++;
      yield { type: 'failed', index, slot, message: message(err) };
    }
  }

  yield { type: 'done', validated, drafts, failed };
}

async function verify(
  question: Question,
  availableLanguages: LanguageId[],
): Promise<{ question: Question; failures: string[] }> {
  // Fill large perf expectations first; this also proves the reference solution
  // against the hand-computed tests, and refuses to fill anything if it fails them.
  const filled = await fillReferenceExpectations(question, availableLanguages);
  if (filled.failures.length > 0) {
    return {
      question: {
        ...question,
        status: 'draft',
        validation: { languagesVerified: [], refSolutionPassesAll: false, failures: filled.failures },
      },
      failures: filled.failures,
    };
  }

  const result = await validateQuestion(filled.question, availableLanguages);
  return { question: result.question, failures: result.failures };
}

/** Validates a raw draft and wraps it in a full bank record. */
async function toQuestion(
  data: unknown,
  provider: AIProvider,
  webSearchUsed: boolean,
  reuseId?: string,
): Promise<Question> {
  // Tags are normalized before validation so an off-vocabulary tag demotes to
  // `custom` instead of throwing the whole question away.
  const normalized =
    data !== null && typeof data === 'object'
      ? { ...(data as Record<string, unknown>), tags: coerceTags((data as Record<string, unknown>).tags) }
      : data;

  const draft = questionDraftSchema.parse(normalized);
  const now = new Date().toISOString();

  return {
    ...draft,
    id: reuseId ?? makeQuestionId(draft.title, draft.slot, now),
    schemaVersion: 1,
    status: 'draft',
    provenance: {
      source: 'ai-generated',
      provider: provider.id,
      model: provider.model,
      generatedAt: now,
      promptVersion: PROMPT_VERSION,
      webSearchUsed,
    },
    validation: { languagesVerified: [], refSolutionPassesAll: false },
    stats: { timesServed: 0, avgPassRate: null },
    createdAt: now,
    updatedAt: now,
  } as Question;
}

/** A validated, human-written question from the same slot makes the best style example. */
function pickExample(bank: QuestionBank, slot: Slot): Question | undefined {
  const sameSlot = bank.filter({ slots: [slot], status: ['validated'] });
  return (
    sameSlot.find((q) => q.provenance.source === 'handwritten') ??
    sameSlot[0] ??
    bank.filter({ status: ['validated'] })[0]
  );
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export { formatQuestionJson };
