import { useEffect, useState } from 'react';
import { api, ApiError, type ExamSummary, type Health } from '../api';
import { navigate } from '../router';
import type { LanguageId, Slot } from '@shared/types';

const SLOT_BLURB: Record<number, string> = {
  1: 'Warm-up',
  2: 'Straightforward',
  3: 'Medium',
  4: 'Hard',
};

export function Home({ health }: { health: Health | null }) {
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [language, setLanguage] = useState<LanguageId | ''>('');
  const [duration, setDuration] = useState(70);
  const [seed, setSeed] = useState('');
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.exams().then((r) => setExams(r.exams)).catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!language && health?.languages.length) setLanguage(health.languages[0]!.id);
  }, [health, language]);

  const counts = health?.countsBySlot ?? {};
  const emptySlots = [1, 2, 3, 4].filter((s) => (counts[String(s)] ?? 0) === 0);
  const canStart = health !== null && emptySlots.length === 0 && (health.languages.length > 0);

  async function start() {
    setStarting(true);
    setError(null);
    try {
      const { exam } = await api.createExam({
        ...(language ? { language: language as LanguageId } : {}),
        durationMinutes: duration,
        ...(seed.trim() ? { seed: seed.trim() } : {}),
      });
      navigate(`/exam/${exam.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
      setStarting(false);
    }
  }

  const active = exams.find((e) => e.status === 'active');

  return (
    <div className="page stack" style={{ gap: '1.5rem' }}>
      <div>
        <h1 style={{ fontSize: 28, letterSpacing: '-0.03em' }}>Mock General Coding Assessment</h1>
        <p className="muted" style={{ marginTop: '0.4rem', maxWidth: '46rem' }}>
          Four questions, {duration} minutes, all visible from the start and answerable in any order. Your
          highest-scoring submission per question is what counts, and you're scored 200–600 on the fraction of
          test cases you pass.
        </p>
      </div>

      {health && health.languages.length === 0 && (
        <div className="banner err">
          No language runtime was found on this machine. Install Python 3 (or make sure it's on your PATH) and
          restart mockGCA.
        </div>
      )}

      {emptySlots.length > 0 && health && (
        <div className="banner warn">
          Slot{emptySlots.length > 1 ? 's' : ''} {emptySlots.join(', ')} {emptySlots.length > 1 ? 'have' : 'has'} no
          validated question, so an assessment can't be drawn yet.{' '}
          <a href="#/bank">Generate some questions</a> to fill the bank.
        </div>
      )}

      {active && (
        <div className="banner info">
          You have an assessment in progress.{' '}
          <a href={`#/exam/${active.id}`}>Resume it</a> — the clock has been running since{' '}
          {new Date(active.startedAt).toLocaleTimeString()}.
        </div>
      )}

      <div className="card">
        <div className="row wrap" style={{ gap: '1.25rem', alignItems: 'flex-end' }}>
          <div>
            <label htmlFor="lang">Language</label>
            <br />
            <select id="lang" value={language} onChange={(e) => setLanguage(e.target.value as LanguageId)}>
              {health?.languages.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="dur">Minutes</label>
            <br />
            <input
              id="dur"
              type="number"
              min={1}
              max={600}
              value={duration}
              style={{ width: '5.5rem' }}
              onChange={(e) => setDuration(Number(e.target.value))}
            />
          </div>

          <div>
            <label htmlFor="seed">Seed (optional — reproduces an exact paper)</label>
            <br />
            <input
              id="seed"
              type="text"
              value={seed}
              placeholder="random"
              style={{ width: '14rem' }}
              onChange={(e) => setSeed(e.target.value)}
            />
          </div>

          <div className="spacer" style={{ flex: 1 }} />

          <button className="primary" disabled={!canStart || starting} onClick={start}>
            {starting ? 'Drawing questions…' : 'Start assessment'}
          </button>
        </div>

        {error && (
          <div className="banner err" style={{ marginTop: '1rem' }}>
            {error}
          </div>
        )}

        <hr />

        <div className="row wrap" style={{ gap: '1.5rem' }}>
          {[1, 2, 3, 4].map((slot) => (
            <div key={slot}>
              <div className="faint" style={{ fontSize: 11.5, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                Slot {slot} · {SLOT_BLURB[slot]}
              </div>
              <div style={{ fontSize: 15 }}>
                <strong>{counts[String(slot)] ?? 0}</strong>{' '}
                <span className="muted">question{(counts[String(slot)] ?? 0) === 1 ? '' : 's'}</span>
              </div>
            </div>
          ))}
        </div>
      </div>

      <div>
        <h2 style={{ fontSize: 17, marginBottom: '0.6rem' }}>Past attempts</h2>
        {exams.length === 0 ? (
          <p className="muted">Nothing yet. Your scores will show up here so you can watch them move.</p>
        ) : (
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <table>
              <thead>
                <tr>
                  <th>Started</th>
                  <th>Status</th>
                  <th>Score</th>
                  <th>Seed</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {exams.map((exam) => (
                  <tr key={exam.id}>
                    <td>{new Date(exam.startedAt).toLocaleString()}</td>
                    <td className="muted">{exam.status}</td>
                    <td>
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {exam.score ?? (exam.status === 'active' ? '—' : '')}
                      </strong>
                    </td>
                    <td className="faint">
                      <code>{exam.seed}</code>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button
                        className="ghost small"
                        onClick={() => navigate(exam.status === 'active' ? `/exam/${exam.id}` : `/report/${exam.id}`)}
                      >
                        {exam.status === 'active' ? 'Resume' : 'Report'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {health && (
        <p className="faint" style={{ fontSize: 12 }}>
          Bank: <code>{health.bankDir}</code> · Data: <code>{health.dataDir}</code>
        </p>
      )}
    </div>
  );
}

export type { Slot };
