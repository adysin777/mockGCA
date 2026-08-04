/**
 * Inspector for a single question. This is where a generated draft gets reviewed:
 * its statement, its tests, its provenance, and — importantly — the reference code
 * that validation will execute, shown before you press the button.
 */
import { useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { Markdown } from '../components/Markdown';
import { CodeEditor } from '../components/CodeEditor';
import { formatValue } from '../components/TestResults';
import type { LanguageId, Question } from '@shared/types';

export function QuestionDetail({
  id,
  onClose,
  onChanged,
}: {
  id: string;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [question, setQuestion] = useState<Question | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<'statement' | 'tests' | 'solution' | 'provenance'>('statement');
  const [refLanguage, setRefLanguage] = useState<LanguageId | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    api
      .question(id)
      .then((r) => {
        setQuestion(r.question);
        setRefLanguage((Object.keys(r.question.referenceSolutions)[0] as LanguageId) ?? null);
      })
      .catch((err: Error) => setError(err.message));
  }, [id]);

  async function validate() {
    setBusy(true);
    setNotice(null);
    try {
      const result = await api.validateQuestion(id);
      setQuestion(result.question);
      const summary = Object.entries(result.outcomes)
        .map(([lang, o]) => `${lang} ${o.passed}/${o.total}`)
        .join(' · ');
      setNotice(
        result.question.status === 'validated'
          ? `Validated — ${summary}`
          : `Still a draft — ${summary || 'nothing could be run'}`,
      );
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(status: string) {
    setBusy(true);
    try {
      const r = await api.setStatus(id, status);
      setQuestion(r.question);
      onChanged();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!confirm('Delete this question permanently?')) return;
    setBusy(true);
    try {
      await api.deleteQuestion(id);
      onChanged();
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="overlay" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        {error && <div className="banner err">{error}</div>}

        {!question ? (
          <div>
            <span className="spin" /> <span className="muted">Loading…</span>
          </div>
        ) : (
          <>
            <div className="row wrap" style={{ gap: '0.4rem' }}>
              <span className="tag">Slot {question.slot}</span>
              <span className="tag">{question.difficulty}</span>
              <span className={`tag ${question.status}`}>{question.status}</span>
              <span className={`tag ${question.provenance.source === 'ai-generated' ? 'ai' : 'handwritten'}`}>
                {question.provenance.source}
              </span>
              <div className="spacer" style={{ flex: 1 }} />
              <button className="ghost small" onClick={onClose}>
                ✕
              </button>
            </div>

            <h2 style={{ fontSize: 20, marginTop: '0.5rem' }}>{question.title}</h2>

            <div className="row wrap" style={{ gap: '0.3rem', margin: '0.5rem 0 1rem' }}>
              {question.tags.topics.map((t) => (
                <span key={t} className="tag topic">
                  {t}
                </span>
              ))}
              {question.tags.patterns.map((p) => (
                <span key={p} className="tag pattern">
                  {p}
                </span>
              ))}
              <span className="tag">{question.tags.complexityTarget}</span>
            </div>

            {question.validation.failures && question.validation.failures.length > 0 && (
              <div className="banner warn" style={{ marginBottom: '1rem' }}>
                <strong>This draft didn't pass verification:</strong>
                <ul style={{ margin: '0.4rem 0 0', paddingLeft: '1.2rem' }}>
                  {question.validation.failures.map((f, i) => (
                    <li key={i}>{f}</li>
                  ))}
                </ul>
              </div>
            )}

            {notice && <div className="banner info" style={{ marginBottom: '1rem' }}>{notice}</div>}

            <div className="row" style={{ gap: '0.25rem', marginBottom: '0.75rem' }}>
              {(['statement', 'tests', 'solution', 'provenance'] as const).map((t) => (
                <button key={t} className={tab === t ? 'small' : 'ghost small'} onClick={() => setTab(t)}>
                  {t === 'tests' ? `tests (${question.tests.length})` : t}
                </button>
              ))}
            </div>

            <div style={{ maxHeight: '45vh', overflowY: 'auto' }}>
              {tab === 'statement' && (
                <>
                  <Markdown text={question.prompt.markdown} />
                  <h3 style={{ fontSize: 14, marginTop: '1rem' }}>Signature</h3>
                  <pre className="md">
                    <code>
                      {question.signature.functionName}(
                      {question.signature.params.map((p) => `${p.name}: ${p.type}`).join(', ')}) →{' '}
                      {question.signature.returns.type}
                    </code>
                  </pre>
                  <h3 style={{ fontSize: 14 }}>Constraints</h3>
                  <ul className="md">
                    {question.prompt.constraints.map((c, i) => (
                      <li key={i}>
                        <code>{c}</code>
                      </li>
                    ))}
                  </ul>
                </>
              )}

              {tab === 'tests' && (
                <table>
                  <thead>
                    <tr>
                      <th>id</th>
                      <th>kind</th>
                      <th>input</th>
                      <th>expected</th>
                      <th>shown</th>
                    </tr>
                  </thead>
                  <tbody>
                    {question.tests.map((t) => (
                      <tr key={t.id}>
                        <td className="faint">{t.id}</td>
                        <td>
                          <span className="tag">{t.kind}</span>
                        </td>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{formatValue(t.input, 120)}</td>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{formatValue(t.expected, 120)}</td>
                        <td className="muted">{t.visible ? 'yes' : 'hidden'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              {tab === 'solution' && (
                <>
                  <div className="row" style={{ marginBottom: '0.5rem' }}>
                    {Object.keys(question.referenceSolutions).map((lang) => (
                      <button
                        key={lang}
                        className={refLanguage === lang ? 'small' : 'ghost small'}
                        onClick={() => setRefLanguage(lang as LanguageId)}
                      >
                        {lang}
                      </button>
                    ))}
                  </div>
                  <div className="banner info" style={{ fontSize: 12.5, marginBottom: '0.6rem' }}>
                    This is the code "Re-verify" executes on your machine. Read it before running it.
                  </div>
                  <div style={{ height: 300, border: '1px solid var(--border)', borderRadius: 6 }}>
                    <CodeEditor
                      value={(refLanguage && question.referenceSolutions[refLanguage]) || ''}
                      language={refLanguage ?? 'plaintext'}
                      onChange={() => undefined}
                      readOnly
                    />
                  </div>
                </>
              )}

              {tab === 'provenance' && (
                <table>
                  <tbody>
                    {Object.entries({
                      id: question.id,
                      source: question.provenance.source,
                      provider: question.provenance.provider ?? '—',
                      model: question.provenance.model ?? '—',
                      'prompt version': question.provenance.promptVersion ?? '—',
                      'web search': String(question.provenance.webSearchUsed ?? false),
                      'nearest question': question.provenance.noveltyCheck
                        ? `${question.provenance.noveltyCheck.nearestId ?? '—'} (${Math.round(
                            question.provenance.noveltyCheck.similarity * 100,
                          )}% overlap)`
                        : '—',
                      'languages verified': question.validation.languagesVerified.join(', ') || 'none',
                      'times served': String(question.stats.timesServed),
                      'average pass rate':
                        question.stats.avgPassRate === null
                          ? '—'
                          : `${Math.round(question.stats.avgPassRate * 100)}%`,
                      created: new Date(question.createdAt).toLocaleString(),
                      updated: new Date(question.updatedAt).toLocaleString(),
                    }).map(([k, v]) => (
                      <tr key={k}>
                        <td className="muted" style={{ width: '12rem' }}>
                          {k}
                        </td>
                        <td style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{v}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <hr />

            <div className="row wrap">
              <button onClick={() => void validate()} disabled={busy}>
                {busy ? 'Running…' : 'Re-verify'}
              </button>
              {question.status !== 'validated' && (
                <button onClick={() => void setStatus('validated')} disabled={busy} title="Serve it without verifying">
                  Force validated
                </button>
              )}
              {question.status !== 'retired' && (
                <button onClick={() => void setStatus('retired')} disabled={busy}>
                  Retire
                </button>
              )}
              <div className="spacer" style={{ flex: 1 }} />
              <button className="danger" onClick={() => void remove()} disabled={busy}>
                Delete
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
