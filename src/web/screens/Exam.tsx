import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, type Exam as ExamData, type PublicQuestion } from '../api';
import { navigate } from '../router';
import { CodeEditor } from '../components/CodeEditor';
import { Markdown } from '../components/Markdown';
import { ResultsList, ResultsSummary, formatValue } from '../components/TestResults';
import type { LanguageId, RunOutcome, Slot } from '@shared/types';

const AUTOSAVE_DELAY_MS = 1200;
const TIME_TICK_MS = 10_000;

const MONACO_LANGUAGE: Record<string, string> = {
  python: 'python',
  javascript: 'javascript',
  typescript: 'typescript',
  cpp: 'cpp',
};

export function Exam({ examId }: { examId: string }) {
  const [exam, setExam] = useState<ExamData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [activeSlot, setActiveSlot] = useState<Slot>(1);
  const [codes, setCodes] = useState<Record<number, string>>({});
  const [languages, setLanguages] = useState<Record<number, LanguageId>>({});
  const [outcomes, setOutcomes] = useState<Record<number, RunOutcome | null>>({});
  const [best, setBest] = useState<Record<number, number>>({});
  const [remainingMs, setRemainingMs] = useState(0);
  const [busy, setBusy] = useState<'run' | 'submit' | null>(null);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [available, setAvailable] = useState<{ id: LanguageId; label: string }[]>([]);

  const finishing = useRef(false);

  // --- load -----------------------------------------------------------

  useEffect(() => {
    let cancelled = false;

    Promise.all([api.exam(examId), api.health()])
      .then(([{ exam: loaded }, health]) => {
        if (cancelled) return;
        if (loaded.status !== 'active') {
          navigate(`/report/${loaded.id}`);
          return;
        }
        setExam(loaded);
        setRemainingMs(loaded.remainingMs);
        setAvailable(health.languages.map((l) => ({ id: l.id, label: l.label })));
        setCodes(Object.fromEntries(loaded.questions.map((q) => [q.slot, q.code])));
        setLanguages(Object.fromEntries(loaded.questions.map((q) => [q.slot, q.language])));
        setBest(Object.fromEntries(loaded.questions.map((q) => [q.slot, q.bestPassRate])));
      })
      .catch((err: Error) => !cancelled && setError(err.message));

    return () => {
      cancelled = true;
    };
  }, [examId]);

  const current = exam?.questions.find((q) => q.slot === activeSlot);
  const question: PublicQuestion | undefined = current?.question;

  // --- finishing ------------------------------------------------------

  const finish = useCallback(async () => {
    if (finishing.current) return;
    finishing.current = true;
    try {
      await api.finish(examId);
    } catch {
      /* the report screen surfaces anything that went wrong */
    }
    navigate(`/report/${examId}`);
  }, [examId]);

  // --- countdown ------------------------------------------------------

  useEffect(() => {
    if (!exam) return;
    const timer = setInterval(() => {
      setRemainingMs((ms) => {
        const next = ms - 1000;
        if (next <= 0) {
          void finish();
          return 0;
        }
        return next;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [exam, finish]);

  // --- autosave -------------------------------------------------------

  const code = codes[activeSlot] ?? '';
  const language = languages[activeSlot] ?? exam?.defaultLanguage ?? 'python';

  useEffect(() => {
    if (!exam) return;
    const handle = setTimeout(() => {
      api.saveState(examId, { slot: activeSlot, code, language }).catch(() => undefined);
    }, AUTOSAVE_DELAY_MS);
    return () => clearTimeout(handle);
  }, [code, language, activeSlot, examId, exam]);

  // --- per-question time tracking -------------------------------------
  // Credits elapsed time to whichever slot is on screen, so the report can show
  // where the 70 minutes actually went.

  const slotRef = useRef(activeSlot);
  slotRef.current = activeSlot;

  useEffect(() => {
    if (!exam) return;
    const tick = setInterval(() => {
      if (document.hidden) return;
      api
        .saveState(examId, { slot: slotRef.current, timeSpentDeltaMs: TIME_TICK_MS })
        .then((r) => setRemainingMs(r.remainingMs))
        .catch(() => undefined);
    }, TIME_TICK_MS);
    return () => clearInterval(tick);
  }, [examId, exam]);

  // --- actions --------------------------------------------------------

  async function execute(scope: 'visible' | 'submit') {
    if (!question || busy) return;
    setBusy(scope === 'visible' ? 'run' : 'submit');
    setError(null);
    try {
      if (scope === 'visible') {
        const { outcome, remainingMs: left } = await api.run(examId, {
          slot: activeSlot,
          code,
          language,
          scope: 'visible',
        });
        setOutcomes((o) => ({ ...o, [activeSlot]: outcome }));
        setRemainingMs(left);
      } else {
        const { outcome, bestPassRate, remainingMs: left } = await api.submit(examId, {
          slot: activeSlot,
          code,
          language,
        });
        setOutcomes((o) => ({ ...o, [activeSlot]: outcome }));
        setBest((b) => ({ ...b, [activeSlot]: bestPassRate }));
        setRemainingMs(left);
      }
    } catch (err) {
      const message = err instanceof ApiError ? err.message : String(err);
      setError(message);
      if (err instanceof ApiError && err.status === 409) void finish();
    } finally {
      setBusy(null);
    }
  }

  function switchLanguage(next: LanguageId) {
    if (!question) return;
    const starter = question.starters[next] ?? '';
    const untouched = code.trim() === (question.starters[language] ?? '').trim() || code.trim() === '';
    setLanguages((l) => ({ ...l, [activeSlot]: next }));
    // Only replace the buffer when nothing has been written yet — never discard work.
    if (untouched) setCodes((c) => ({ ...c, [activeSlot]: starter }));
  }

  function resetToStarter() {
    if (!question) return;
    setCodes((c) => ({ ...c, [activeSlot]: question.starters[language] ?? '' }));
  }

  // --- keyboard shortcuts ---------------------------------------------

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        void execute(event.shiftKey ? 'submit' : 'visible');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // --- render ---------------------------------------------------------

  if (error && !exam) {
    return (
      <div className="page">
        <div className="banner err">{error}</div>
        <button style={{ marginTop: '1rem' }} onClick={() => navigate('/')}>
          Back to home
        </button>
      </div>
    );
  }

  if (!exam || !question || !current) {
    return (
      <div className="page">
        <span className="spin" /> <span className="muted">Loading assessment…</span>
      </div>
    );
  }

  const outcome = outcomes[activeSlot] ?? null;

  return (
    <div className="exam">
      <div className="exam-bar">
        {exam.questions.map((q) => {
          const rate = best[q.slot] ?? 0;
          return (
            <button
              key={q.slot}
              className={`slot-tab ${q.slot === activeSlot ? 'active' : ''}`}
              onClick={() => setActiveSlot(q.slot)}
            >
              <span className="num">Q{q.slot}</span>
              <span className="faint" style={{ fontSize: 11.5 }}>
                {q.question.difficulty}
              </span>
              <span className="state">
                {rate > 0 ? (
                  <span className={rate === 1 ? 'text-passed' : 'text-error'}>{Math.round(rate * 100)}%</span>
                ) : (
                  <span className="faint">—</span>
                )}
              </span>
            </button>
          );
        })}

        <div className="spacer" style={{ flex: 1 }} />

        <div className={`timer ${remainingMs < 60_000 ? 'critical' : remainingMs < 300_000 ? 'low' : ''}`}>
          {formatClock(remainingMs)}
        </div>

        <div className="row" style={{ padding: '0 0 0 0.5rem' }}>
          <button className="small" onClick={() => setConfirmFinish(true)}>
            Finish
          </button>
        </div>
      </div>

      <div className="exam-body">
        <div className="statement">
          <div className="row wrap" style={{ gap: '0.4rem', marginBottom: '0.5rem' }}>
            <span className="tag">Q{question.slot}</span>
            <span className="tag">{question.difficulty}</span>
            <span className="tag">~{question.targetMinutes} min</span>
            {question.topics.map((t) => (
              <span key={t} className="tag topic">
                {t}
              </span>
            ))}
          </div>

          <h2>{question.title}</h2>
          <p className="faint" style={{ fontSize: 12, margin: '0.15rem 0 1rem' }}>
            {question.totalTests} test cases ({question.visibleTests.length} shown, {question.hiddenTestCount} hidden)
          </p>

          <Markdown text={question.markdown} />

          <h3 style={{ fontSize: 15, marginTop: '1.5rem' }}>Function</h3>
          <pre className="md" style={{ margin: '0.4rem 0' }}>
            <code>
              {question.signature.functionName}(
              {question.signature.params.map((p) => `${p.name}: ${p.type}`).join(', ')}) →{' '}
              {question.signature.returns.type}
            </code>
          </pre>
          {question.signature.params.some((p) => p.description) && (
            <ul className="md" style={{ marginTop: '0.3rem' }}>
              {question.signature.params
                .filter((p) => p.description)
                .map((p) => (
                  <li key={p.name}>
                    <code>{p.name}</code> — {p.description}
                  </li>
                ))}
            </ul>
          )}

          <h3 style={{ fontSize: 15, marginTop: '1.5rem' }}>Examples</h3>
          {question.examples.map((example, i) => (
            <div key={i} style={{ margin: '0.6rem 0' }}>
              <pre className="md" style={{ margin: 0 }}>
                <code>
                  input:    {formatValue(example.input)}
                  {'\n'}
                  expected: {formatValue(example.expected)}
                </code>
              </pre>
              {example.explanation && (
                <p className="muted" style={{ margin: '0.3rem 0 0', fontSize: 13 }}>
                  {example.explanation}
                </p>
              )}
            </div>
          ))}

          <h3 style={{ fontSize: 15, marginTop: '1.5rem' }}>Constraints</h3>
          <ul className="md">
            {question.constraints.map((c, i) => (
              <li key={i}>
                <code>{c}</code>
              </li>
            ))}
          </ul>
        </div>

        <div className="editor-pane">
          <div className="editor-toolbar">
            <select value={language} onChange={(e) => switchLanguage(e.target.value as LanguageId)}>
              {available.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.label}
                </option>
              ))}
            </select>

            <button className="ghost small" onClick={resetToStarter} title="Restore the starter code">
              Reset
            </button>

            <div className="spacer" style={{ flex: 1 }} />

            {current.submissions.length > 0 && (
              <span className="faint" style={{ fontSize: 12 }}>
                {current.submissions.length} submission{current.submissions.length === 1 ? '' : 's'} · best{' '}
                {Math.round((best[activeSlot] ?? 0) * 100)}%
              </span>
            )}

            <button className="small" disabled={busy !== null} onClick={() => execute('visible')} title="Ctrl/Cmd+Enter">
              {busy === 'run' ? 'Running…' : 'Run'}
            </button>
            <button
              className="primary small"
              disabled={busy !== null}
              onClick={() => execute('submit')}
              title="Ctrl/Cmd+Shift+Enter"
            >
              {busy === 'submit' ? 'Submitting…' : 'Submit'}
            </button>
          </div>

          <div className="editor-host">
            <CodeEditor
              value={code}
              language={MONACO_LANGUAGE[language] ?? 'plaintext'}
              onChange={(value) => setCodes((c) => ({ ...c, [activeSlot]: value }))}
            />
          </div>

          <div className="results-pane">
            <div className="results-header">
              <strong style={{ fontSize: 13 }}>Tests</strong>
              {outcome ? (
                <ResultsSummary outcome={outcome} />
              ) : (
                <span className="faint" style={{ fontSize: 12.5 }}>
                  Run against the {question.visibleTests.length} shown tests, or submit to run all{' '}
                  {question.totalTests}.
                </span>
              )}
              <div className="spacer" style={{ flex: 1 }} />
              {busy && <span className="spin" />}
            </div>

            {error && <div className="banner err" style={{ margin: '0.5rem 0.75rem' }}>{error}</div>}

            {outcome ? (
              <ResultsList outcome={outcome} />
            ) : (
              <div style={{ padding: '0.75rem' }}>
                {question.visibleTests.map((test, i) => (
                  <div key={test.id} className="test-detail" style={{ background: 'transparent', paddingLeft: 0 }}>
                    <span className="k">test {i + 1}</span>
                    <span className="v">{formatValue(test.input)}</span>
                    <span className="k">expected</span>
                    <span className="v">{formatValue(test.expected)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {confirmFinish && (
        <div className="overlay" onClick={() => setConfirmFinish(false)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2 style={{ fontSize: 18 }}>Finish the assessment?</h2>
            <p className="muted">
              This ends the attempt and reveals the hidden tests and reference solutions. You can't go back to it
              afterwards.
            </p>
            <div className="row" style={{ marginTop: '1rem' }}>
              {exam.questions.map((q) => (
                <span key={q.slot} className="tag">
                  Q{q.slot}: {Math.round((best[q.slot] ?? 0) * 100)}%
                </span>
              ))}
            </div>
            <div className="row" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
              <button onClick={() => setConfirmFinish(false)}>Keep working</button>
              <button className="primary" onClick={() => void finish()}>
                Finish and see my score
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}
