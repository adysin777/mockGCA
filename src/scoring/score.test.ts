import { describe, expect, it } from 'vitest';
import type { ExamQuestionState, Question, Slot, Submission } from '../shared/types.js';
import { bestSubmission, scoreExam, tierFor } from './score.js';

function submission(passed: number, total: number, at = '2026-01-01T00:00:00.000Z'): Submission {
  return { at, language: 'python', code: '', passed, total, passRate: total === 0 ? 0 : passed / total, results: [] };
}

function state(slot: Slot, submissions: Submission[], timeSpentMs = 0): ExamQuestionState {
  return { slot, questionId: `q${slot}`, language: 'python', code: '', submissions, timeSpentMs };
}

const lookup = (id: string): Question | undefined =>
  ({
    id,
    title: `Question ${id}`,
    difficulty: 'medium',
    tags: { topics: id === 'q1' ? ['arrays'] : ['graph'] },
    tests: [],
  }) as unknown as Question;

describe('scoreExam', () => {
  it('gives 600 for a perfect assessment', () => {
    const report = scoreExam({
      questions: [1, 2, 3, 4].map((s) => state(s as Slot, [submission(10, 10)])),
      lookup,
    });

    expect(report.score).toBe(600);
    expect(report.tier).toBe('elite');
    expect(report.solvedFully).toBe(4);
  });

  it('gives the floor of 200 when nothing is submitted', () => {
    const report = scoreExam({ questions: [1, 2, 3, 4].map((s) => state(s as Slot, [])), lookup });

    expect(report.score).toBe(200);
    expect(report.attempted).toBe(0);
    expect(report.raw).toBe(0);
  });

  it('weights each question equally regardless of test count', () => {
    // Q1 has 2 tests, Q2 has 100. Solving only Q1 must still be worth a full quarter.
    const report = scoreExam({
      questions: [
        state(1, [submission(2, 2)]),
        state(2, [submission(0, 100)]),
        state(3, [submission(0, 10)]),
        state(4, [submission(0, 10)]),
      ],
      lookup,
    });

    expect(report.raw).toBeCloseTo(0.25);
    expect(report.score).toBe(300);
  });

  it('awards partial credit proportionally', () => {
    const report = scoreExam({
      questions: [
        state(1, [submission(10, 10)]),
        state(2, [submission(5, 10)]),
        state(3, [submission(0, 10)]),
        state(4, [submission(0, 10)]),
      ],
      lookup,
    });

    // (1 + 0.5 + 0 + 0) / 4 = 0.375 -> 200 + 150
    expect(report.raw).toBeCloseTo(0.375);
    expect(report.score).toBe(350);
  });

  it('keeps the highest-scoring submission, not the last one', () => {
    const report = scoreExam({
      questions: [
        state(1, [submission(10, 10, '2026-01-01T00:00:00Z'), submission(1, 10, '2026-01-01T00:05:00Z')]),
        state(2, [submission(0, 10)]),
        state(3, [submission(0, 10)]),
        state(4, [submission(0, 10)]),
      ],
      lookup,
    });

    expect(report.questions[0]?.passRate).toBe(1);
    expect(report.score).toBe(300);
  });

  it('splits the 400-point range evenly across questions', () => {
    const report = scoreExam({
      questions: [1, 2, 3, 4].map((s) => state(s as Slot, [submission(10, 10)])),
      lookup,
    });

    expect(report.questions.every((q) => q.points === 100)).toBe(true);
  });

  it('ranks the weakest topic first in the breakdown', () => {
    const report = scoreExam({
      questions: [
        state(1, [submission(10, 10)]),
        state(2, [submission(0, 10)]),
        state(3, [submission(0, 10)]),
        state(4, [submission(0, 10)]),
      ],
      lookup,
    });

    expect(report.topicBreakdown[0]?.topic).toBe('graph');
    expect(report.topicBreakdown[0]?.passRate).toBe(0);
    expect(report.topicBreakdown.at(-1)?.topic).toBe('arrays');
  });
});

describe('bestSubmission', () => {
  it('returns null when there are no submissions', () => {
    expect(bestSubmission(state(1, []))).toBeNull();
  });

  it('prefers the later submission when pass rates tie', () => {
    const first = submission(5, 10, '2026-01-01T00:00:00Z');
    const second = submission(5, 10, '2026-01-01T00:10:00Z');
    expect(bestSubmission(state(1, [first, second]))?.at).toBe(second.at);
  });
});

describe('tierFor', () => {
  it.each([
    [200, 'below'],
    [349, 'below'],
    [350, 'borderline'],
    [425, 'solid'],
    [475, 'competitive'],
    [525, 'elite'],
    [600, 'elite'],
  ])('maps %i to %s', (score, expected) => {
    expect(tierFor(score)).toBe(expected);
  });
});
