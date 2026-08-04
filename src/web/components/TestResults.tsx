/** Shared renderer for a list of test results, used live and in the report. */
import { useState } from 'react';
import type { RunOutcome, TestResult } from '@shared/types';

export function formatValue(value: unknown, maxLength = 800): string {
  if (value === undefined) return '—';
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}… (${text.length} chars)` : text;
}

const STATUS_LABEL: Record<TestResult['status'], string> = {
  passed: 'Passed',
  failed: 'Wrong answer',
  error: 'Runtime error',
  timeout: 'Timed out',
};

export function TestRow({ result, index }: { result: TestResult; index: number }) {
  const [open, setOpen] = useState(false);
  const hasDetail = result.input !== undefined || result.stderr !== undefined;

  return (
    <div className="test-row">
      <div
        className="test-summary"
        onClick={() => hasDetail && setOpen((v) => !v)}
        style={{ cursor: hasDetail ? 'pointer' : 'default' }}
      >
        <span className={`status-dot status-${result.status}`} />
        <span style={{ minWidth: '4.5rem' }}>Test {index + 1}</span>
        <span className={`text-${result.status}`} style={{ minWidth: '7.5rem' }}>
          {STATUS_LABEL[result.status]}
        </span>
        <span className="tag">{result.kind}</span>
        {!result.visible && <span className="tag">hidden</span>}
        <span className="spacer" style={{ flex: 1 }} />
        <span className="faint" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {result.durationMs}ms
        </span>
        {hasDetail && <span className="faint">{open ? '▾' : '▸'}</span>}
      </div>

      {open && hasDetail && (
        <div className="test-detail">
          {result.input !== undefined && (
            <>
              <span className="k">input</span>
              <span className="v">{formatValue(result.input)}</span>
              <span className="k">expected</span>
              <span className="v">{formatValue(result.expected)}</span>
              {result.status !== 'passed' && (
                <>
                  <span className="k">actual</span>
                  <span className="v text-failed">{formatValue(result.actual)}</span>
                </>
              )}
            </>
          )}
          {result.stderr && (
            <>
              <span className="k">output</span>
              <span className="v" style={{ color: '#ffb4ab' }}>
                {result.stderr}
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function ResultsList({ outcome }: { outcome: RunOutcome }) {
  if (outcome.compileError) {
    return (
      <div>
        <pre className="output">{outcome.compileError}</pre>
      </div>
    );
  }

  return (
    <div>
      {outcome.results.map((result, index) => (
        <TestRow key={result.testId} result={result} index={index} />
      ))}
    </div>
  );
}

export function ResultsSummary({ outcome }: { outcome: RunOutcome }) {
  const pct = outcome.total === 0 ? 0 : Math.round((outcome.passed / outcome.total) * 100);
  const tone = outcome.passed === outcome.total ? 'text-passed' : outcome.passed === 0 ? 'text-failed' : 'text-error';
  return (
    <strong className={tone}>
      {outcome.passed}/{outcome.total} passed ({pct}%)
    </strong>
  );
}
