/**
 * AI provider abstraction. Two paths, one interface:
 *
 *  - `claude-code`   shells out to the Claude Code CLI. Preferred when it's installed:
 *                    it runs a real agent loop (so it can web-search current GCA
 *                    archetypes and iterate) and it bills against an existing Claude
 *                    subscription rather than per-token API spend.
 *  - `anthropic-api` talks to the Messages API with `output_config.format`, which
 *                    guarantees the response matches our JSON Schema. Needs
 *                    ANTHROPIC_API_KEY.
 *
 * Neither stores a key: `claude-code` uses whatever the CLI is already logged into,
 * and `anthropic-api` reads the environment at call time.
 */
import { spawn } from 'node:child_process';
import type { AppConfig, ProviderId } from '../config.js';

export const DEFAULT_MODEL = 'claude-sonnet-5';

export interface CompletionRequest {
  system: string;
  prompt: string;
  /** JSON Schema the response must conform to. */
  schema: Record<string, unknown>;
  /** Let the provider search the web for source material. */
  allowWebSearch?: boolean;
  maxTokens?: number;
  /** Aborts a stuck generation. */
  signal?: AbortSignal;
}

export interface CompletionResult {
  data: unknown;
  /** True when the provider actually performed a web search. */
  webSearchUsed: boolean;
  model: string;
  raw?: string;
}

export interface AIProvider {
  id: ProviderId;
  label: string;
  model: string;
  complete(request: CompletionRequest): Promise<CompletionResult>;
}

export class ProviderError extends Error {
  constructor(
    message: string,
    readonly provider: ProviderId,
  ) {
    super(message);
    this.name = 'ProviderError';
  }
}

export class NoProviderError extends Error {
  constructor() {
    super(
      'No AI provider is available. Either install the Claude Code CLI and sign in ' +
        '(https://claude.com/claude-code), or set ANTHROPIC_API_KEY in your environment.',
    );
    this.name = 'NoProviderError';
  }
}

// ---------------------------------------------------------------------------
// Availability
// ---------------------------------------------------------------------------

let claudeCliPath: string | null | undefined;

/** Locates the Claude Code CLI once per process. */
export async function findClaudeCli(): Promise<string | null> {
  if (claudeCliPath !== undefined) return claudeCliPath;

  const command = process.env.MOCKGCA_CLAUDE_BIN ?? 'claude';
  claudeCliPath = await new Promise<string | null>((resolve) => {
    let child;
    try {
      child = spawn(command, ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' });
    } catch {
      resolve(null);
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
      resolve(null);
    }, 8000);
    child.on('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? command : null);
    });
  });

  return claudeCliPath;
}

export function hasApiKey(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY);
}

export interface ProviderDescription {
  id: ProviderId;
  label: string;
  available: boolean;
  detail: string;
}

export async function describeProviders(config: AppConfig): Promise<ProviderDescription[]> {
  const cli = await findClaudeCli();
  return [
    {
      id: 'claude-code',
      label: 'Claude Code CLI',
      available: cli !== null,
      detail: cli
        ? 'Uses your existing Claude subscription. Can search the web for source material.'
        : 'Not found on PATH. Install from https://claude.com/claude-code.',
    },
    {
      id: 'anthropic-api',
      label: 'Anthropic API',
      available: hasApiKey(),
      detail: hasApiKey()
        ? `Using ANTHROPIC_API_KEY with ${config.model ?? DEFAULT_MODEL}.`
        : 'Set ANTHROPIC_API_KEY to enable.',
    },
  ];
}

/** Picks the configured provider, or the best available one. */
export async function createProvider(config: AppConfig): Promise<AIProvider> {
  const model = config.model ?? DEFAULT_MODEL;
  const { ClaudeCodeProvider } = await import('./claudeCode.js');
  const { AnthropicApiProvider } = await import('./anthropicApi.js');

  if (config.provider === 'anthropic-api') {
    if (!hasApiKey()) throw new ProviderError('ANTHROPIC_API_KEY is not set.', 'anthropic-api');
    return new AnthropicApiProvider(model);
  }

  const cli = await findClaudeCli();
  if (config.provider === 'claude-code') {
    if (!cli) throw new ProviderError('The Claude Code CLI was not found on PATH.', 'claude-code');
    return new ClaudeCodeProvider(cli, model);
  }

  // Auto: prefer the CLI (no per-token cost), fall back to the API.
  if (cli) return new ClaudeCodeProvider(cli, model);
  if (hasApiKey()) return new AnthropicApiProvider(model);
  throw new NoProviderError();
}

// ---------------------------------------------------------------------------
// JSON extraction
// ---------------------------------------------------------------------------

/**
 * Pulls a JSON object out of model output that may be wrapped in prose or a fenced
 * code block. Brace counting is string- and escape-aware so braces inside a problem
 * statement don't throw it off.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();

  try {
    return JSON.parse(trimmed);
  } catch {
    /* fall through to extraction */
  }

  const fence = /```(?:json)?\s*\n([\s\S]*?)```/.exec(trimmed);
  const haystack = fence?.[1] ?? trimmed;

  const start = haystack.indexOf('{');
  if (start === -1) throw new Error('the model returned no JSON object');

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < haystack.length; i++) {
    const char = haystack[i]!;

    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === '\\') {
      if (inString) escaped = true;
      continue;
    }
    if (char === '"') {
      inString = !inString;
      continue;
    }
    if (inString) continue;

    if (char === '{') depth++;
    else if (char === '}') {
      depth--;
      if (depth === 0) {
        return JSON.parse(haystack.slice(start, i + 1));
      }
    }
  }

  throw new Error('the model returned a truncated or unbalanced JSON object');
}
