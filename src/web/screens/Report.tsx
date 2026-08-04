import { useEffect, useState } from 'react';
import { api, type FullReport } from '../api';
import { navigate } from '../router';
import { TestRow } from '../components/TestResults';
import { CodeEditor } from '../components/CodeEditor';
import type { LanguageId } from '@shared/types';

const TIER_LABEL: Record<string, string> = {
  elite: 'Elite — roughly the top decile',
  competitive: 'Competitive — a strong signal',
  solid: 'Solid — passable for most mid-level bars',
  borderline: 'Borderline',
  below: 'Below the usual threshold',
};

export function Report({ examId }: { examId: string }) {
  const [report, setReport] = useState<FullReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const [showReference, setShowReference] = useState<Record<number, boolean>>({});

  useEffect(() => {
    api
      .report(examId)
      .then((r) => setReport(r.report))
      .catch((err: Error) => setError(err.message));
  }, [examId]);

  if (error) {
    return (
      <div className="page">
        <div className="banner err">{error}</div>
        <button style={{ marginTop: '1rem' }} onClick={() => navigate('/')}>
          Back to home
        </button>
      </div>
    );
  }

  if (!report) {
    return (
      <div className="page">
        <span className="spin" /> <span className="muted">Scoring…</span>
      </div>
    );
  }

  const markerPosition = ((report.score - 200) / 400) * 100;

  return (
    <div className="page stack" style={{ gap: '1.5rem' }}>
      <div className="card">
        <div className="score-hero">
          <div className={`score-number tier-${report.tier}`}>{report.score}</div>
          <div>
            <div style={{ fontSize: 16, fontWeight: 600 }}>{TIER_LABEL[report.tier]}</div>
            <div className="muted">
              {report.solvedFully} of {report.questions.length} solved completely · {report.attempted} attempted ·{' '}
              {formatDuration(report.totalTimeMs)} of coding time
            </div>
          </div>
        </div>

        <div className="scale">
          <div className="marker" style={{ left: `calc(${Math.min(100, Math.max(0, markerPosition))}% - 1.5px)` }} />
        </div>
        <div className="row faint" style={{ fontSize: 11.5, justifyContent: 'space-between' }}>
          <span>200</span>
          <span>350</span>
          <span>425</span>
          <span>475</span>
          <span>525</span>
          <span>600</span>
        </div>

        {report.status === 'expired' && (
          <div className="banner warn" style={{ marginTop: '1rem' }}>
            Time ran out before you finished. Everything you had submitted still counted.
          </div>
        )}
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
        <table>
          <thead>
            <tr>
              <th style={{ width: '3rem' }} />
              <th>Question</th>
              <th style={{ width: '9rem' }}>Tests passed</th>
              <th style={{ width: '7rem' }}>Points</th>
              <th style={{ width: '6rem' }}>Attempts</th>
              <th style={{ width: '7rem' }}>Time</th>
            </tr>
          </thead>
          <tbody>
            {report.questions.map((q) => (
              <tr key={q.slot} style={{ cursor: 'pointer' }} onClick={() => setOpenSlot(openSlot === q.slot ? null : q.slot)}>
                <td>
                  <strong>Q{q.slot}</strong>
                </td>
                <td>
                  <div>{q.title}</div>
                  <div className="row wrap" style={{ gap: '0.3rem', marginTop: '0.25rem' }}>
                    {q.topics.map((t) => (
                      <span key={t} className="tag topic">
                        {t}
                      </span>
                    ))}
                  </div>
                </td>
                <td>
                  <div style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {q.passed}/{q.total}
                  </div>
                  <div className="meter" style={{ marginTop: '0.3rem' }}>
                    <div
                      style={{
                        width: `${q.passRate * 100}%`,
                        background: q.passRate === 1 ? 'var(--pass)' : q.passRate === 0 ? 'var(--fail)' : 'var(--warn)',
                      }}
                    />
                  </div>
                </td>
                <td style={{ fontVariantNumeric: 'tabular-nums' }}>{q.points}</td>
                <td className="muted">{q.attempts}</td>
                <td className="muted">{formatDuration(q.timeSpentMs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report.topicBreakdown.length > 0 && (
        <div className="card">
          <h2 style={{ fontSize: 16, marginBottom: '0.75rem' }}>By topic</h2>
          <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>
            Weakest first — this is where practice pays off fastest.
          </p>
          <div className="stack" style={{ gap: '0.5rem' }}>
            {report.topicBreakdown.map((t) => (
              <div key={t.topic} className="row" style={{ gap: '0.75rem' }}>
                <span className="tag topic" style={{ minWidth: '9rem', justifyContent: 'center' }}>
                  {t.topic}
                </span>
                <div className="meter" style={{ flex: 1 }}>
                  <div
                    style={{
                      width: `${t.passRate * 100}%`,
                      background: t.passRate === 1 ? 'var(--pass)' : t.passRate === 0 ? 'var(--fail)' : 'var(--warn)',
                    }}
                  />
                </div>
                <span className="muted" style={{ minWidth: '3rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                  {Math.round(t.passRate * 100)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      <div>
        <h2 style={{ fontSize: 17, marginBottom: '0.6rem' }}>Test-by-test breakdown</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Hidden tests are revealed now the assessment is over. Click a test to see its input and what your code
          returned.
        </p>

        <div className="stack" style={{ gap: '0.75rem' }}>
          {report.details.map((detail) => {
            const open = openSlot === detail.slot;
            const summary = report.questions.find((q) => q.slot === detail.slot);
            return (
              <div key={detail.slot} className="card" style={{ padding: 0, overflow: 'hidden' }}>
                <div
                  className="row"
                  style={{ padding: '0.75rem 1rem', cursor: 'pointer' }}
                  onClick={() => setOpenSlot(open ? null : detail.slot)}
                >
                  <strong>Q{detail.slot}</strong>
                  <span>{detail.title}</span>
                  <span className="tag">{detail.complexityTarget}</span>
                  <div className="spacer" style={{ flex: 1 }} />
                  <span className="muted">
                    {summary?.passed}/{summary?.total}
                  </span>
                  <span className="faint">{open ? '▾' : '▸'}</span>
                </div>

                {open && (
                  <div>
                    {detail.results.length === 0 ? (
                      <p className="muted" style={{ padding: '0 1rem 1rem' }}>
                        You didn't submit anything for this question.
                      </p>
                    ) : (
                      detail.results.map((result, index) => (
                        <TestRow key={result.testId} result={result} index={index} />
                      ))
                    )}

                    <div className="row" style={{ padding: '0.75rem 1rem' }}>
                      <button
                        className="small"
                        onClick={() => setShowReference((s) => ({ ...s, [detail.slot]: !s[detail.slot] }))}
                      >
                        {showReference[detail.slot] ? 'Hide' : 'Show'} reference solution
                      </button>
                    </div>

                    {showReference[detail.slot] && (
                      <div style={{ height: 320, borderTop: '1px solid var(--border)' }}>
                        <CodeEditor
                          value={pickReference(detail.referenceSolutions, detail.language)}
                          language={referenceLanguage(detail.referenceSolutions, detail.language)}
                          onChange={() => undefined}
                          readOnly
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="row">
        <button className="primary" onClick={() => navigate('/')}>
          Take another assessment
        </button>
        <button onClick={() => navigate('/bank')}>Browse the question bank</button>
        <div className="spacer" style={{ flex: 1 }} />
        <span className="faint" style={{ fontSize: 12 }}>
          seed <code>{report.seed}</code> — reuse it to retake this exact paper
        </span>
      </div>

      <p className="faint" style={{ fontSize: 12 }}>
        mockGCA's score is a documented approximation, not a prediction of a real CodeSignal result — the official
        formula isn't public. Watch the trend across attempts rather than any single number.
      </p>
    </div>
  );
}

function pickReference(solutions: Partial<Record<LanguageId, string>>, preferred: LanguageId): string {
  return solutions[preferred] ?? Object.values(solutions)[0] ?? 'No reference solution was stored.';
}

function referenceLanguage(solutions: Partial<Record<LanguageId, string>>, preferred: LanguageId): string {
  if (solutions[preferred]) return preferred;
  return Object.keys(solutions)[0] ?? 'plaintext';
}

function formatDuration(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
}
