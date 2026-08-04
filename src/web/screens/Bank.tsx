import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError, type BankListing, type ProviderDescription } from '../api';
import { GenerateModal } from './Generate';
import { QuestionDetail } from './QuestionDetail';
import type { QuestionIndexEntry } from '@shared/types';

export function Bank() {
  const [listing, setListing] = useState<BankListing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [slot, setSlot] = useState<string>('');
  const [status, setStatus] = useState<string>('');
  const [source, setSource] = useState<string>('');
  const [topic, setTopic] = useState<string>('');
  const [selected, setSelected] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  const [providers, setProviders] = useState<ProviderDescription[]>([]);

  const reload = useCallback(async () => {
    try {
      setListing(
        await api.bank({
          ...(search ? { search } : {}),
          ...(slot ? { slots: slot } : {}),
          ...(status ? { status } : {}),
          ...(source ? { source } : {}),
          ...(topic ? { topicsAny: topic } : {}),
        }),
      );
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }, [search, slot, status, source, topic]);

  useEffect(() => {
    const handle = setTimeout(() => void reload(), 200);
    return () => clearTimeout(handle);
  }, [reload]);

  useEffect(() => {
    api.providers().then((r) => setProviders(r.providers)).catch(() => undefined);
  }, []);

  const anyProvider = providers.some((p) => p.available);
  const questions = listing?.questions ?? [];

  const bySlot = useMemo(() => {
    const groups = new Map<number, QuestionIndexEntry[]>();
    for (const q of questions) {
      const list = groups.get(q.slot) ?? [];
      list.push(q);
      groups.set(q.slot, list);
    }
    return [...groups.entries()].sort((a, b) => a[0] - b[0]);
  }, [questions]);

  return (
    <div className="page stack" style={{ gap: '1.25rem' }}>
      <div className="row wrap">
        <div>
          <h1 style={{ fontSize: 24, letterSpacing: '-0.02em' }}>Question bank</h1>
          <p className="muted" style={{ margin: '0.25rem 0 0' }}>
            {listing ? `${listing.total} question${listing.total === 1 ? '' : 's'}` : 'Loading…'}
            {questions.length !== listing?.total && ` · ${questions.length} matching`}
          </p>
        </div>
        <div className="spacer" style={{ flex: 1 }} />
        <button className="primary" onClick={() => setGenerating(true)} disabled={!anyProvider}>
          ✨ Find new questions
        </button>
      </div>

      {!anyProvider && providers.length > 0 && (
        <div className="banner warn">
          No AI provider is available, so new questions can't be generated. Install the{' '}
          <a href="https://claude.com/claude-code">Claude Code CLI</a> and sign in, or set{' '}
          <code>ANTHROPIC_API_KEY</code> before starting mockGCA.
        </div>
      )}

      {error && <div className="banner err">{error}</div>}

      <div className="card">
        <div className="row wrap" style={{ gap: '0.75rem' }}>
          <input
            type="text"
            placeholder="Search titles and statements…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ flex: 1, minWidth: '14rem' }}
          />
          <select value={slot} onChange={(e) => setSlot(e.target.value)}>
            <option value="">All slots</option>
            {[1, 2, 3, 4].map((s) => (
              <option key={s} value={s}>
                Slot {s}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any status</option>
            <option value="validated">Validated</option>
            <option value="draft">Draft</option>
            <option value="retired">Retired</option>
          </select>
          <select value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">Any source</option>
            <option value="handwritten">Handwritten</option>
            <option value="ai-generated">AI-generated</option>
            <option value="imported">Imported</option>
          </select>
          <select value={topic} onChange={(e) => setTopic(e.target.value)}>
            <option value="">Any topic</option>
            {listing?.facets.topics.map((t) => (
              <option key={t.value} value={t.value}>
                {t.value} ({t.count})
              </option>
            ))}
          </select>
        </div>
      </div>

      {bySlot.length === 0 && listing && (
        <p className="muted">No questions match these filters.</p>
      )}

      {bySlot.map(([slotNumber, entries]) => (
        <div key={slotNumber}>
          <h2 style={{ fontSize: 15, marginBottom: '0.5rem' }} className="muted">
            Slot {slotNumber}
          </h2>
          <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
            <table>
              <thead>
                <tr>
                  <th>Title</th>
                  <th style={{ width: '22rem' }}>Tags</th>
                  <th style={{ width: '6rem' }}>Tests</th>
                  <th style={{ width: '8rem' }}>Status</th>
                  <th style={{ width: '9rem' }}>Source</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((q) => (
                  <tr key={q.id} onClick={() => setSelected(q.id)} style={{ cursor: 'pointer' }}>
                    <td>
                      <div>{q.title}</div>
                      <div className="faint" style={{ fontSize: 11.5 }}>
                        {q.complexityTarget} · ~{q.targetMinutes} min
                      </div>
                    </td>
                    <td>
                      <div className="row wrap" style={{ gap: '0.25rem' }}>
                        {q.topics.map((t) => (
                          <span key={t} className="tag topic">
                            {t}
                          </span>
                        ))}
                        {q.patterns.slice(0, 2).map((p) => (
                          <span key={p} className="tag pattern">
                            {p}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="muted">{q.testCount}</td>
                    <td>
                      <span className={`tag ${q.status}`}>{q.status}</span>
                    </td>
                    <td>
                      <span className={`tag ${q.source === 'ai-generated' ? 'ai' : 'handwritten'}`}>
                        {q.source === 'ai-generated' ? 'AI' : q.source}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}

      {selected && (
        <QuestionDetail
          id={selected}
          onClose={() => setSelected(null)}
          onChanged={() => void reload()}
        />
      )}

      {generating && (
        <GenerateModal
          providers={providers}
          topics={listing?.facets.topics.map((t) => t.value) ?? []}
          onClose={() => {
            setGenerating(false);
            void reload();
          }}
        />
      )}
    </div>
  );
}
