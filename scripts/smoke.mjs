#!/usr/bin/env node
/**
 * End-to-end smoke test against the built artifact.
 *
 * Starts the real server exactly as a user would, then drives a whole assessment
 * through the HTTP API: draw a paper, submit a correct solution, finish, check the
 * score. Written in plain Node with no dependencies so it runs identically on Linux,
 * macOS and Windows in CI.
 *
 * Usage: node scripts/smoke.mjs
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 7900 + (process.pid % 90);
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
function check(label, condition, detail = '') {
  if (condition) {
    console.log(`  ok    ${label}`);
  } else {
    failures++;
    console.error(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(method, endpoint, body) {
  const response = await fetch(BASE + endpoint, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  const payload = text ? JSON.parse(text) : {};
  if (!response.ok) throw new Error(`${method} ${endpoint} -> ${response.status}: ${text.slice(0, 300)}`);
  return payload;
}

async function waitForServer(timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const health = await call('GET', '/api/health');
      if (health.ok) return health;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error('the server did not start within the timeout');
}

const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockgca-smoke-'));

const server = spawn(process.execPath, [path.join(root, 'dist', 'server', 'cli.js'), '--port', String(PORT), '--no-open'], {
  cwd: root,
  env: { ...process.env, MOCKGCA_HOME: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});

let serverOutput = '';
server.stdout.on('data', (d) => (serverOutput += d.toString()));
server.stderr.on('data', (d) => (serverOutput += d.toString()));

try {
  console.log(`mockGCA smoke test on port ${PORT}`);

  const health = await waitForServer();
  check('server starts and reports healthy', health.ok);
  check('seed bank is copied on first run', health.questionCount >= 8, `got ${health.questionCount}`);
  check(
    'every slot has a validated question',
    [1, 2, 3, 4].every((s) => health.countsBySlot[String(s)] > 0),
    JSON.stringify(health.countsBySlot),
  );
  check('at least one language runtime is detected', health.languages.length > 0);
  check('no question failed to load', health.loadWarnings.length === 0, JSON.stringify(health.loadWarnings));

  const index = await fetch(`${BASE}/`).then((r) => r.text());
  check('web UI is served', index.includes('<div id="root">'));

  const languages = health.languages.map((l) => l.id);
  const language = languages.includes('python') ? 'python' : languages[0];

  const { exam } = await call('POST', '/api/exams', { seed: 'smoke', language });
  check('exam draws four questions', exam.questions.length === 4);
  check(
    'one question per slot',
    JSON.stringify(exam.questions.map((q) => q.slot)) === '[1,2,3,4]',
    JSON.stringify(exam.questions.map((q) => q.slot)),
  );
  check('clock starts at the full duration', exam.remainingMs > 69 * 60 * 1000);

  // Hidden tests must never reach the browser while the exam is live.
  const leaked = [];
  for (const q of exam.questions) {
    const { question } = await call('GET', `/api/bank/${q.question.id}`);
    const blob = JSON.stringify(q.question);
    for (const test of question.tests.filter((t) => !t.visible)) {
      if (blob.includes(`"${test.id}"`)) leaked.push(`${question.id}:${test.id}`);
    }
  }
  check('hidden tests are not exposed during the exam', leaked.length === 0, leaked.join(', '));

  // Submit the reference solution for the first slot and expect a perfect run.
  const first = exam.questions[0];
  const { question: full } = await call('GET', `/api/bank/${first.question.id}`);
  const solution = full.referenceSolutions[language];
  check('a reference solution exists for the chosen language', Boolean(solution));

  const submitted = await call('POST', `/api/exams/${exam.id}/submit`, {
    slot: first.slot,
    code: solution,
    language,
  });
  check(
    'reference solution passes every test',
    submitted.outcome.passRate === 1,
    `${submitted.outcome.passed}/${submitted.outcome.total}`,
  );

  // A deliberately broken submission must not lower the recorded best.
  const worse = await call('POST', `/api/exams/${exam.id}/submit`, {
    slot: first.slot,
    code: language === 'python' ? 'def nope():\n    return 1\n' : 'function nope() { return 1; }',
    language,
  });
  check('highest-scoring submission is kept', worse.bestPassRate === 1, String(worse.bestPassRate));

  const { report } = await call('POST', `/api/exams/${exam.id}/finish`);
  check('finishing produces a score', typeof report.score === 'number');
  check('one solved question scores 300', report.score === 300, String(report.score));
  check('score stays inside the 200-600 range', report.score >= 200 && report.score <= 600);
  check(
    'hidden tests are revealed in the report',
    report.details.some((d) => d.results.some((r) => !r.visible && r.expected !== undefined)),
  );
  check('report includes the reference solutions', report.details.every((d) => Object.keys(d.referenceSolutions).length > 0));

  const again = await call('POST', '/api/exams', { seed: 'smoke', allowRepeats: true });
  check(
    'the same seed redraws the same paper',
    JSON.stringify(again.exam.questions.map((q) => q.question.id)) ===
      JSON.stringify(exam.questions.map((q) => q.question.id)),
  );

  const providers = await call('GET', '/api/generate/providers');
  check('provider discovery responds', Array.isArray(providers.providers) && providers.providers.length === 2);
} catch (err) {
  failures++;
  console.error(`\n  FAIL  ${err.message}`);
  if (serverOutput) console.error(`\n--- server output ---\n${serverOutput}`);
} finally {
  server.kill();
  await fs.rm(dataDir, { recursive: true, force: true }).catch(() => undefined);
}

if (failures > 0) {
  console.error(`\n${failures} smoke check(s) failed.`);
  process.exit(1);
}
console.log('\nAll smoke checks passed.');
