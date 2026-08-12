/**
 * Tests the Claude Code provider against a stub CLI, so they run anywhere -- no real
 * `claude` binary, no login, no tokens.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ClaudeCodeProvider } from './claudeCode.js';
import { ProviderError } from './provider.js';

let workDir: string;

/**
 * Writes a fake `claude` as a Node script that prints `stdout`, then exits with
 * `exitCode`. Invoked as `node <script>`, so it works identically on Windows.
 */
async function fakeCli(name: string, stdout: string, exitCode = 0, stderr = ''): Promise<string> {
  const file = path.join(workDir, `${name}.mjs`);
  await fs.writeFile(
    file,
    [
      // Drain stdin so the provider's write() never fails with EPIPE.
      'process.stdin.resume();',
      'process.stdin.on("data", () => {});',
      'process.stdin.on("end", () => {',
      `  process.stdout.write(${JSON.stringify(stdout)});`,
      stderr ? `  process.stderr.write(${JSON.stringify(stderr)});` : '',
      `  process.exit(${exitCode});`,
      '});',
    ].join('\n'),
    'utf8',
  );
  return file;
}

function provider(script: string): ClaudeCodeProvider {
  // `command` is the executable; the script path rides along as the first arg via a
  // tiny shim, so we point the provider at node and prepend the script.
  return new ClaudeCodeProvider(process.execPath, 'claude-sonnet-5', [script]);
}

function envelope(fields: Record<string, unknown>): string {
  return JSON.stringify({ type: 'result', subtype: 'success', ...fields });
}

const request = {
  system: 'sys',
  prompt: 'make a question',
  schema: { type: 'object' },
};

beforeAll(async () => {
  workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mockgca-cli-test-'));
});

afterAll(async () => {
  await fs.rm(workDir, { recursive: true, force: true });
});

describe('ClaudeCodeProvider', () => {
  it('parses a successful envelope', async () => {
    const script = await fakeCli('ok', envelope({ result: '{"title":"Something"}' }));
    const result = await provider(script).complete(request);

    expect(result.data).toEqual({ title: 'Something' });
    expect(result.model).toBe('claude-sonnet-5');
  });

  it('extracts JSON even when the model wraps it in a markdown fence', async () => {
    const fenced = '```json\n{"title":"Fenced"}\n```';
    const script = await fakeCli('fenced', envelope({ result: fenced }));
    const result = await provider(script).complete(request);

    expect(result.data).toEqual({ title: 'Fenced' });
  });

  /**
   * Regression: the CLI reports "Not logged in" as a valid JSON envelope on stdout
   * while exiting non-zero. Reporting only the exit code hid the one thing the user
   * needed to know.
   */
  it('surfaces the not-logged-in message even when the CLI exits non-zero', async () => {
    const script = await fakeCli(
      'unauthed',
      envelope({ is_error: true, result: 'Not logged in · Please run /login' }),
      1,
    );

    await expect(provider(script).complete(request)).rejects.toThrow(/not signed in|\/login/i);
    await expect(provider(script).complete(request)).rejects.toBeInstanceOf(ProviderError);
  });

  it('reports the envelope reason for other errors instead of the exit code', async () => {
    const script = await fakeCli('quota', envelope({ is_error: true, result: 'Credit balance too low' }), 1);

    await expect(provider(script).complete(request)).rejects.toThrow(/Credit balance too low/);
  });

  it('falls back to the exit code when stdout holds no envelope', async () => {
    const script = await fakeCli('broken', 'not json at all', 3, 'segfault');

    await expect(provider(script).complete(request)).rejects.toThrow(/exited with code 3/);
  });

  it('reports unparseable model output clearly', async () => {
    const script = await fakeCli('prose', envelope({ result: 'Sure! Here is your question.' }));

    await expect(provider(script).complete(request)).rejects.toThrow(/JSON/i);
  });

  it('fails cleanly when the binary does not exist', async () => {
    const missing = new ClaudeCodeProvider(path.join(workDir, 'definitely-not-here'), 'claude-sonnet-5');

    await expect(missing.complete(request)).rejects.toThrow(/could not start/i);
  });
});
