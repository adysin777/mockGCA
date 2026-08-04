/**
 * Scoring, modelled on the real GCA's published behaviour:
 *   - the highest-scoring submission per question is what counts;
 *   - credit is proportional to test cases passed (partial credit is real);
 *   - test cases are weighted equally within and across the four questions, so each
 *     question contributes an equal share regardless of how many tests it carries;
 *   - the result is reported on a 200-600 scale.
 *
 * CodeSignal does not publish the exact formula. See docs/SCORING.md for what this
 * approximates and where it deliberately differs.
 */
import {
  SCORE_MAX,
  SCORE_MIN,
  type ExamQuestionState,
  type Question,
  type QuestionScore,
  type ScoreReport,
  type ScoreTier,
  type Submission,
  type Topic,
  type TopicBreakdown,
} from '../shared/types.js';

/** Tier boundaries as reported for the 2026 rescale. */
const TIERS: { tier: ScoreTier; min: number; label: string }[] = [
  { tier: 'elite', min: 525, label: 'Elite — top decile' },
  { tier: 'competitive', min: 475, label: 'Competitive — a strong signal' },
  { tier: 'solid', min: 425, label: 'Solid — passable for most mid-level bars' },
  { tier: 'borderline', min: 350, label: 'Borderline' },
  { tier: 'below', min: 0, label: 'Below the usual threshold' },
];

export function tierFor(score: number): ScoreTier {
  return TIERS.find((t) => score >= t.min)!.tier;
}

export function tierLabel(tier: ScoreTier): string {
  return TIERS.find((t) => t.tier === tier)!.label;
}

/** The submission that counts: the highest pass rate, latest one winning ties. */
export function bestSubmission(state: ExamQuestionState): Submission | null {
  let best: Submission | null = null;
  for (const submission of state.submissions) {
    if (!best || submission.passRate >= best.passRate) best = submission;
  }
  return best;
}

export interface ScoreInput {
  questions: ExamQuestionState[];
  /** Question records, for titles, difficulty and topics. */
  lookup: (id: string) => Question | undefined;
}

export function scoreExam({ questions, lookup }: ScoreInput): ScoreReport {
  const pointsPerQuestion = questions.length > 0 ? (SCORE_MAX - SCORE_MIN) / questions.length : 0;

  const scored: QuestionScore[] = questions.map((state) => {
    const question = lookup(state.questionId);
    const best = bestSubmission(state);
    const passRate = best?.passRate ?? 0;

    return {
      slot: state.slot,
      questionId: state.questionId,
      title: question?.title ?? state.questionId,
      difficulty: question?.difficulty ?? 'medium',
      passRate,
      passed: best?.passed ?? 0,
      total: best?.total ?? question?.tests.length ?? 0,
      attempts: state.submissions.length,
      timeSpentMs: state.timeSpentMs,
      points: Math.round(passRate * pointsPerQuestion),
      topics: question?.tags.topics ?? [],
    };
  });

  const raw = scored.length === 0 ? 0 : scored.reduce((sum, q) => sum + q.passRate, 0) / scored.length;
  const score = Math.round(SCORE_MIN + raw * (SCORE_MAX - SCORE_MIN));

  return {
    score,
    tier: tierFor(score),
    raw,
    questions: scored,
    topicBreakdown: buildTopicBreakdown(scored),
    totalTimeMs: scored.reduce((sum, q) => sum + q.timeSpentMs, 0),
    solvedFully: scored.filter((q) => q.passRate === 1).length,
    attempted: scored.filter((q) => q.attempts > 0).length,
  };
}

/** Mean pass rate per topic, weakest first — that's the actionable end of the list. */
function buildTopicBreakdown(scored: QuestionScore[]): TopicBreakdown[] {
  const byTopic = new Map<Topic, { total: number; count: number }>();

  for (const question of scored) {
    for (const topic of question.topics) {
      const entry = byTopic.get(topic) ?? { total: 0, count: 0 };
      entry.total += question.passRate;
      entry.count += 1;
      byTopic.set(topic, entry);
    }
  }

  return [...byTopic.entries()]
    .map(([topic, { total, count }]) => ({ topic, passRate: total / count, questionCount: count }))
    .sort((a, b) => a.passRate - b.passRate || a.topic.localeCompare(b.topic));
}

/** "1h 04m" / "7m 32s" for the report. */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return `${hours}h ${String(minutes).padStart(2, '0')}m`;
  return `${minutes}m ${String(seconds).padStart(2, '0')}s`;
}
