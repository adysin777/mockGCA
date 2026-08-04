/**
 * The "Find new questions" flow.
 *
 * Generation takes minutes, so every stage is streamed and shown as it happens rather
 * than leaving a spinner running with nothing to look at.
 */
import { useRef, useState } from 'react';
import { ApiError, streamGeneration, type ProviderDescription } from '../api';
import type { Slot } from '@shared/types';

interface LogLine {
  text: string;
  tone: 'info' | 'ok' | 'warn' | 'err';
}

export function GenerateModal({
  providers,
  topics,
  onClose,
}: {
  providers: ProviderDescription[];
  topics: string[];
  onClose: () => void;
}) {
  const usable = providers.filter((p) => p.available);
  const [provider, setProvider] = useState(usable[0]?.id ?? '');
  const [count, setCount] = useState(2);
  const [slots, setSlots] = useState<Slot[]>([1, 2, 3, 4]);
  const [emphasize, setEmphasize] = useState('');
  const [webSearch, setWebSearch] = useState(false);
  const [running, setRunning] = useState(false);
  const [done, setDone] = useState(false);
  const [log, setLog] = useState<LogLine[]>([]);
  const abort = useRef<AbortController | null>(null);

  const append = (text: string, tone: LogLine['tone'] = 'info') => setLog((l) => [...l, { text, tone }]);

  const supportsWebSearch = provider === 'claude-code';

  async function run() {
    setRunning(true);
    setDone(false);
    setLog([]);
    abort.current = new AbortController();

    try {
      const events = streamGeneration(
        {
          count,
          slots,
          ...(emphasize.trim()
            ? { topicsEmphasize: emphasize.split(',').map((t) => t.trim()).filter(Boolean) }
            : {}),
          allowWebSearch: supportsWebSearch && webSearch,
          ...(provider ? { provider } : {}),
        },
        abort.current.signal,
      );

      for await (const event of events) {
        const type = event.type as string;

        if (type === 'start') {
          append(`Generating ${event.total} question(s) with ${event.provider} (${event.model})…`);
        } else if (type === 'stage') {
          append(`  [${Number(event.index) + 1}/${event.total}] ${event.message}`);
        } else if (type === 'question') {
          const failures = (event.failures as string[]) ?? [];
          if (event.status === 'validated') {
            append(`  ✓ "${event.title}" — verified and added to slot ${event.slot}`, 'ok');
          } else {
            append(`  ! "${event.title}" — saved as a draft (slot ${event.slot})`, 'warn');
            for (const f of failures) append(`      ${f}`, 'warn');
          }
          const similarity = Number(event.similarity ?? 0);
          if (similarity > 0.4 && similarity < 0.7) {
            append(`      note: ${Math.round(similarity * 100)}% overlap with an existing question`, 'warn');
          }
        } else if (type === 'failed') {
          append(`  ✗ ${event.message}`, 'err');
        } else if (type === 'done') {
          append(
            `Finished: ${event.validated} validated, ${event.drafts} draft(s), ${event.failed} failed.`,
            Number(event.validated) > 0 ? 'ok' : 'warn',
          );
          setDone(true);
        }
      }
    } catch (err) {
      if (abort.current?.signal.aborted) append('Cancelled.', 'warn');
      else append(err instanceof ApiError ? err.message : String(err), 'err');
      setDone(true);
    } finally {
      setRunning(false);
    }
  }

  return (
    <div className="overlay" onClick={() => !running && onClose()}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h2 style={{ fontSize: 19 }}>Find new questions</h2>
        <p className="muted" style={{ marginTop: '0.35rem' }}>
          The AI writes a question, its test cases and a reference solution. mockGCA then runs that solution
          against every one of those tests on this machine — only questions that actually pass are marked
          validated and become eligible for an assessment.
        </p>

        {!running && !done && (
          <>
            <div className="grid-2" style={{ marginTop: '1.25rem' }}>
              <div>
                <label htmlFor="provider">Provider</label>
                <br />
                <select
                  id="provider"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  style={{ width: '100%' }}
                >
                  {usable.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </select>
                <div className="faint" style={{ fontSize: 11.5, marginTop: '0.3rem' }}>
                  {usable.find((p) => p.id === provider)?.detail}
                </div>
              </div>

              <div>
                <label htmlFor="count">How many</label>
                <br />
                <input
                  id="count"
                  type="number"
                  min={1}
                  max={20}
                  value={count}
                  onChange={(e) => setCount(Number(e.target.value))}
                  style={{ width: '6rem' }}
                />
                <div className="faint" style={{ fontSize: 11.5, marginTop: '0.3rem' }}>
                  Each one takes a couple of minutes to write and verify.
                </div>
              </div>
            </div>

            <div style={{ marginTop: '1rem' }}>
              <label>Slots to fill</label>
              <div className="row wrap" style={{ marginTop: '0.35rem' }}>
                {([1, 2, 3, 4] as Slot[]).map((s) => (
                  <label key={s} className="row" style={{ gap: '0.35rem', color: 'var(--text)' }}>
                    <input
                      type="checkbox"
                      checked={slots.includes(s)}
                      onChange={(e) =>
                        setSlots((current) =>
                          e.target.checked ? [...current, s].sort() : current.filter((x) => x !== s),
                        )
                      }
                    />
                    Slot {s}
                  </label>
                ))}
              </div>
            </div>

            <div style={{ marginTop: '1rem' }}>
              <label htmlFor="topics">Emphasize topics (comma separated, optional)</label>
              <br />
              <input
                id="topics"
                type="text"
                value={emphasize}
                onChange={(e) => setEmphasize(e.target.value)}
                placeholder={topics.slice(0, 3).join(', ') || 'graph, dynamic-programming'}
                style={{ width: '100%' }}
              />
            </div>

            {supportsWebSearch && (
              <label className="row" style={{ gap: '0.4rem', marginTop: '1rem', color: 'var(--text)' }}>
                <input type="checkbox" checked={webSearch} onChange={(e) => setWebSearch(e.target.checked)} />
                Let it search the web first to calibrate against current GCA-style questions (slower)
              </label>
            )}

            <div className="banner info" style={{ marginTop: '1.25rem', fontSize: 12.5 }}>
              Verification runs the AI's reference solution on your machine as a normal process. Review generated
              code before trusting it — see "Running code safely" in the README.
            </div>

            <div className="row" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
              <button onClick={onClose}>Cancel</button>
              <button className="primary" onClick={() => void run()} disabled={slots.length === 0 || !provider}>
                Generate {count} question{count === 1 ? '' : 's'}
              </button>
            </div>
          </>
        )}

        {(running || done) && (
          <>
            <div className="gen-log" style={{ marginTop: '1.25rem' }}>
              {log.map((line, i) => (
                <div key={i} className={`line ${line.tone}`}>
                  {line.text}
                </div>
              ))}
              {running && (
                <div className="line">
                  <span className="spin" /> working…
                </div>
              )}
            </div>

            <div className="row" style={{ marginTop: '1.25rem', justifyContent: 'flex-end' }}>
              {running ? (
                <button className="danger" onClick={() => abort.current?.abort()}>
                  Cancel
                </button>
              ) : (
                <>
                  <button onClick={() => setDone(false)}>Generate more</button>
                  <button className="primary" onClick={onClose}>
                    Done
                  </button>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
