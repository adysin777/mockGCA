/**
 * Provider backed by the Claude Code CLI in headless mode.
 *
 * `claude -p --output-format json` runs the full agent loop and prints a JSON envelope
 * whose `result` field holds the assistant's final text. Tools are pre-approved with
 * `--allowedTools` so an unattended run never blocks on a permission prompt, and the
 * tool list is deliberately narrow: WebSearch/WebFetch for research, nothing that can
 * touch the filesystem or run commands.
 */
import { spawn } from 'node:child_process';
import type { AIProvider, CompletionRequest, CompletionResult } from './provider.js';
import { ProviderError, extractJson } from './provider.js';

/** Generating a full question with tests is slow; allow for a long agent loop. */
const TIMEOUT_MS = 10 * 60 * 1000;

interface ClaudeCliEnvelope {
  type?: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  total_cost_usd?: number;
  session_id?: string;
}

export class ClaudeCodeProvider implements AIProvider {
  readonly id = 'claude-code' as const;
  readonly label = 'Claude Code CLI';

  constructor(
    private readonly command: string,
    readonly model: string,
    /** Args inserted before the CLI's own flags, e.g. when `command` is a launcher. */
    private readonly prefixArgs: string[] = [],
  ) {}

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const tools = request.allowWebSearch ? ['WebSearch', 'WebFetch'] : [];

    const args = [
      ...this.prefixArgs,
      '-p',
      '--output-format',
      'json',
      '--model',
      this.model,
      // An explicit allowlist keeps this agent to research only: it cannot write
      // files or execute anything, and it never blocks on a permission prompt.
      '--disallowedTools',
      'Bash,Write,Edit,NotebookEdit,Task',
      '--append-system-prompt',
      request.system,
    ];

    if (tools.length > 0) {
      args.push('--allowedTools', tools.join(','));
    }

    const prompt = [
      request.prompt,
      '',
      'Return ONLY a single JSON object conforming exactly to this JSON Schema.',
      'No prose, no explanation, no markdown fence around it.',
      '',
      JSON.stringify(request.schema),
    ].join('\n');

    const stdout = await this.run(args, prompt, request.signal);

    let envelope: ClaudeCliEnvelope;
    try {
      envelope = JSON.parse(stdout) as ClaudeCliEnvelope;
    } catch {
      throw new ProviderError(`the CLI returned unparseable output:\n${stdout.slice(0, 500)}`, this.id);
    }

    if (envelope.is_error || typeof envelope.result !== 'string') {
      // `result` carries the human-readable reason; `subtype` is often just "success"
      // even on failure, so it's a poor thing to show.
      const detail = envelope.result ?? envelope.subtype ?? 'unknown error';
      if (/not logged in|\/login|authentication/i.test(detail)) {
        throw new ProviderError(
          'the Claude Code CLI is not signed in. Run `claude` in a terminal and complete /login, ' +
            'then try again — or set ANTHROPIC_API_KEY and pick the Anthropic API provider instead.',
          this.id,
        );
      }
      throw new ProviderError(`the CLI reported an error: ${detail}`, this.id);
    }

    let data: unknown;
    try {
      data = extractJson(envelope.result);
    } catch (err) {
      throw new ProviderError(
        `could not read JSON from the model's reply: ${err instanceof Error ? err.message : String(err)}`,
        this.id,
      );
    }

    return {
      data,
      webSearchUsed: Boolean(request.allowWebSearch),
      model: this.model,
      raw: envelope.result,
    };
  }

  private run(args: string[], prompt: string, signal?: AbortSignal): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawn(this.command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        shell: process.platform === 'win32',
        env: cleanEnv(),
      });

      let stdout = '';
      let stderr = '';
      let settled = false;

      const finish = (err: Error | null, value?: string) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (err) {
          try {
            child.kill('SIGTERM');
          } catch {
            /* already gone */
          }
          reject(err);
        } else {
          resolve(value!);
        }
      };

      const onAbort = () => finish(new ProviderError('generation was cancelled', this.id));
      signal?.addEventListener('abort', onAbort, { once: true });

      const timer = setTimeout(
        () => finish(new ProviderError(`the CLI did not respond within ${TIMEOUT_MS / 60000} minutes`, this.id)),
        TIMEOUT_MS,
      );

      child.stdout.on('data', (chunk) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk) => {
        if (stderr.length < 4000) stderr += chunk.toString();
      });

      child.on('error', (err) =>
        finish(new ProviderError(`could not start the Claude Code CLI: ${err.message}`, this.id)),
      );

      child.on('close', (code) => {
        // The CLI reports real failures ("Not logged in · Please run /login", quota
        // errors, API errors) as a well-formed JSON envelope on stdout *and* exits
        // non-zero. Hand that envelope back so complete() can surface the actual
        // reason; the exit code alone tells the user nothing actionable.
        if (code === 0 || looksLikeEnvelope(stdout)) {
          finish(null, stdout);
          return;
        }
        const detail = stderr.trim() || stdout.trim();
        finish(
          new ProviderError(
            `the CLI exited with code ${code}${detail ? `: ${detail.slice(0, 500)}` : ''}`,
            this.id,
          ),
        );
      });

      child.stdin.write(prompt);
      child.stdin.end();
    });
  }
}

/** True when stdout holds the CLI's JSON result envelope rather than raw noise. */
function looksLikeEnvelope(stdout: string): boolean {
  const trimmed = stdout.trim();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as { type?: unknown };
    return typeof parsed === 'object' && parsed !== null && parsed.type === 'result';
  } catch {
    return false;
  }
}

/**
 * mockGCA may itself be started from inside a Claude Code session, which leaves
 * CLAUDE_CODE_* variables in the environment. Inheriting them makes the nested CLI
 * think it's resuming the parent's session, so they're stripped.
 */
function cleanEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key === 'CLAUDECODE' || key.startsWith('CLAUDE_CODE_')) delete env[key];
  }
  return env;
}
