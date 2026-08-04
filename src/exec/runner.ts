/**
 * Executes candidate code against a question's tests.
 *
 * Design notes:
 *  - One process runs the whole batch (spawning per test is far too slow), and the
 *    parent enforces per-test timeouts by watching the harness's line protocol.
 *  - When a test times out we kill the process and **restart with the remaining
 *    tests**. That's what makes partial credit work: a brute-force solution that
 *    blows the perf test still earns every test it did pass.
 *  - Comparison happens here, not in the harness, so all languages are judged
 *    identically.
 *
 * SECURITY: submitted code runs as a normal child process with your user's
 * privileges. There is no syscall sandbox. See README "Running code safely".
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { LanguageId, Question, RunOutcome, TestCase, TestResult, TestStatus } from '../shared/types.js';
import { compareValues } from './compare.js';
import { MARKER, type HarnessEvent } from './harness.js';
import { detectRuntimes, getAdapter, type DetectedRuntime } from './languages.js';

/** Ceiling on a whole run, however many tests it holds. */
const TOTAL_BUDGET_MS = 180_000;
/** Grace for interpreter startup before the first test is expected. */
const STARTUP_BUDGET_MS = 15_000;
const MAX_CAPTURED_STDOUT = 4_000;
const MAX_STDERR = 8_000;

export interface RunRequest {
  question: Question;
  language: LanguageId;
  code: string;
  /** `visible` is the Run button; `all` is Submit and validation. */
  scope: 'visible' | 'all';
  /** Include inputs/expected/actual for hidden tests (report + validation only). */
  reveal?: boolean;
}

export class RuntimeUnavailableError extends Error {
  constructor(language: LanguageId) {
    super(`No runtime found for ${language} on this machine.`);
    this.name = 'RuntimeUnavailableError';
  }
}

export async function runTests(request: RunRequest): Promise<RunOutcome> {
  const { question, language, code, scope, reveal = false } = request;
  const startedAt = Date.now();

  const runtime = (await detectRuntimes()).get(language);
  if (!runtime) throw new RuntimeUnavailableError(language);

  const tests = scope === 'visible' ? question.tests.filter((t) => t.visible) : question.tests;
  if (tests.length === 0) {
    return { ok: true, results: [], passed: 0, total: 0, passRate: 0, durationMs: 0 };
  }

  const adapter = getAdapter(language);
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockgca-'));

  try {
    // Pin CommonJS so `require` works in the harness and .ts resolution is stable.
    await fs.writeFile(path.join(workDir, 'package.json'), JSON.stringify({ type: 'commonjs' }), 'utf8');
    await fs.writeFile(path.join(workDir, adapter.fileName), adapter.buildSource(code, question), 'utf8');

    const collected = new Map<string, TestResult>();
    let compileError: string | undefined;
    let pending = [...tests];
    let guard = 0;

    while (pending.length > 0 && guard <= tests.length + 1 && Date.now() - startedAt < TOTAL_BUDGET_MS) {
      guard++;
      const pass = await runPass({ workDir, adapter, runtime, question, tests: pending });

      if (!pass.sawReady) {
        compileError =
          pass.loadError ?? (cleanStderr(pass.stderr) || 'Your program exited before any test ran.');
        break;
      }

      for (const [id, outcome] of pass.outcomes) {
        const test = pending.find((t) => t.id === id);
        if (test) collected.set(id, judge(test, outcome, question, reveal));
      }

      if (pass.blockedTestId) {
        const test = pending.find((t) => t.id === pass.blockedTestId);
        if (test) {
          collected.set(test.id, {
            testId: test.id,
            kind: test.kind,
            visible: test.visible,
            status: 'timeout',
            durationMs: timeoutFor(test, question),
            ...(test.visible || reveal ? { input: test.input, expected: test.expected } : {}),
            stderr: `Timed out after ${timeoutFor(test, question)}ms.`,
          });
        }
      }

      const remaining = pending.filter((t) => !collected.has(t.id));
      if (remaining.length === pending.length) {
        // No progress this pass -- fail the head test so the loop always terminates.
        const stuck = remaining[0]!;
        collected.set(stuck.id, {
          testId: stuck.id,
          kind: stuck.kind,
          visible: stuck.visible,
          status: 'error',
          durationMs: 0,
          ...(stuck.visible || reveal ? { input: stuck.input, expected: stuck.expected } : {}),
          stderr: cleanStderr(pass.stderr) || 'The process exited unexpectedly.',
        });
        pending = remaining.slice(1);
      } else {
        pending = remaining;
      }
    }

    // Anything still unaccounted for (budget exhausted) counts as a timeout.
    for (const test of pending) {
      collected.set(test.id, {
        testId: test.id,
        kind: test.kind,
        visible: test.visible,
        status: 'timeout',
        durationMs: 0,
        ...(test.visible || reveal ? { input: test.input, expected: test.expected } : {}),
        stderr: 'Not run: the overall time budget for this submission was exhausted.',
      });
    }

    const results = tests.map(
      (t) =>
        collected.get(t.id) ?? {
          testId: t.id,
          kind: t.kind,
          visible: t.visible,
          status: 'error' as TestStatus,
          durationMs: 0,
          stderr: compileError ?? 'Not run.',
        },
    );
    const passed = results.filter((r) => r.status === 'passed').length;

    return {
      ok: !compileError,
      ...(compileError ? { compileError } : {}),
      results,
      passed,
      total: results.length,
      passRate: results.length === 0 ? 0 : passed / results.length,
      durationMs: Date.now() - startedAt,
    };
  } finally {
    await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// A single pass over a list of tests
// ---------------------------------------------------------------------------

interface TestOutcome {
  value?: unknown;
  error?: string;
  ms: number;
  stdout: string;
}

interface PassResult {
  outcomes: Map<string, TestOutcome>;
  /** The test that was still running when we had to kill the process. */
  blockedTestId: string | null;
  sawReady: boolean;
  loadError?: string;
  stderr: string;
}

function timeoutFor(test: TestCase, question: Question): number {
  return test.timeoutMs ?? question.timeoutMs;
}

async function runPass(ctx: {
  workDir: string;
  adapter: ReturnType<typeof getAdapter>;
  runtime: DetectedRuntime;
  question: Question;
  tests: TestCase[];
}): Promise<PassResult> {
  const { workDir, adapter, runtime, question, tests } = ctx;
  const testsFile = path.join(workDir, 'tests.json');
  await fs.writeFile(
    testsFile,
    JSON.stringify(tests.map((t) => ({ id: t.id, input: t.input }))),
    'utf8',
  );

  const outcomes = new Map<string, TestOutcome>();
  const byId = new Map(tests.map((t) => [t.id, t]));

  return new Promise<PassResult>((resolve) => {
    const child = spawn(runtime.command, [...runtime.prefixArgs, adapter.fileName, testsFile], {
      cwd: workDir,
      stdio: ['ignore', 'pipe', 'pipe'],
      // A detached process group lets us kill grandchildren too.
      detached: process.platform !== 'win32',
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1', NODE_OPTIONS: '' },
    });

    let stdoutBuffer = '';
    let stderr = '';
    let sawReady = false;
    let loadError: string | undefined;
    let currentId: string | null = null;
    let currentStartedAt = Date.now();
    let capturedStdout = '';
    let settled = false;

    const finish = (blockedTestId: string | null) => {
      if (settled) return;
      settled = true;
      clearInterval(watchdog);
      killTree(child);
      resolve({ outcomes, blockedTestId, sawReady, ...(loadError ? { loadError } : {}), stderr });
    };

    // Enforces per-test (and startup) deadlines from the parent, which is the only
    // place that can do it portably.
    const watchdog = setInterval(() => {
      const elapsed = Date.now() - currentStartedAt;
      if (currentId === null) {
        if (!sawReady && elapsed > STARTUP_BUDGET_MS) finish(null);
        return;
      }
      const test = byId.get(currentId);
      const limit = test ? timeoutFor(test, question) : question.timeoutMs;
      if (elapsed > limit + 250) finish(currentId);
    }, 50);

    child.on('error', (err) => {
      stderr += `\n${err.message}`;
      finish(currentId);
    });

    child.stderr?.on('data', (chunk) => {
      if (stderr.length < MAX_STDERR) stderr += chunk.toString();
    });

    child.stdout?.on('data', (chunk) => {
      stdoutBuffer += chunk.toString();
      let newline: number;
      while ((newline = stdoutBuffer.indexOf('\n')) !== -1) {
        const line = stdoutBuffer.slice(0, newline);
        stdoutBuffer = stdoutBuffer.slice(newline + 1);

        if (!line.startsWith(MARKER)) {
          // The candidate's own print/console.log output.
          if (capturedStdout.length < MAX_CAPTURED_STDOUT) capturedStdout += `${line}\n`;
          continue;
        }

        let event: HarnessEvent;
        try {
          event = JSON.parse(line.slice(MARKER.length)) as HarnessEvent;
        } catch {
          continue;
        }

        switch (event.t) {
          case 'ready':
            sawReady = true;
            currentStartedAt = Date.now();
            break;
          case 'loaderror':
            loadError = event.error ?? 'The solution could not be loaded.';
            break;
          case 'start':
            currentId = event.id ?? null;
            currentStartedAt = Date.now();
            capturedStdout = '';
            break;
          case 'result':
            if (event.id) {
              outcomes.set(event.id, { value: event.value, ms: event.ms ?? 0, stdout: capturedStdout });
            }
            currentId = null;
            currentStartedAt = Date.now();
            break;
          case 'error':
            if (event.id) {
              outcomes.set(event.id, {
                error: event.error ?? 'Unknown error',
                ms: event.ms ?? 0,
                stdout: capturedStdout,
              });
            }
            currentId = null;
            currentStartedAt = Date.now();
            break;
          case 'done':
            finish(null);
            break;
        }
      }
    });

    child.on('close', () => finish(currentId));
  });
}

/** Judges one raw outcome against the expected value. */
function judge(test: TestCase, outcome: TestOutcome, question: Question, reveal: boolean): TestResult {
  const show = test.visible || reveal;
  const base = {
    testId: test.id,
    kind: test.kind,
    visible: test.visible,
    durationMs: Math.round(outcome.ms),
    ...(show ? { input: test.input, expected: test.expected } : {}),
  };

  if (outcome.error !== undefined) {
    return { ...base, status: 'error', stderr: joinOutput(outcome.stdout, outcome.error) };
  }

  const correct = compareValues(outcome.value, test.expected, question.compare);
  return {
    ...base,
    status: correct ? 'passed' : 'failed',
    ...(show ? { actual: outcome.value } : {}),
    ...(outcome.stdout.trim() ? { stderr: outcome.stdout.trim() } : {}),
  };
}

function joinOutput(stdout: string, error: string): string {
  const parts = [stdout.trim(), error.trim()].filter(Boolean);
  return parts.join('\n--\n');
}

/** Strips Node's experimental warnings so real errors aren't buried. */
function cleanStderr(stderr: string): string {
  return stderr
    .split('\n')
    .filter((line) => !/ExperimentalWarning|--trace-warnings|Type Stripping is an experimental/.test(line))
    .join('\n')
    .trim()
    .slice(0, MAX_STDERR);
}

function killTree(child: ReturnType<typeof spawn>): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    } else if (child.pid) {
      // Negative pid targets the whole detached process group.
      process.kill(-child.pid, 'SIGKILL');
    }
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      /* already gone */
    }
  }
}
