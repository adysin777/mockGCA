/**
 * Provider backed by the Messages API.
 *
 * Uses `output_config.format` (structured outputs, generally available -- no beta
 * header) so the response is guaranteed to match our JSON Schema. Plain `fetch`
 * rather than the SDK: it's one endpoint, and it keeps mockGCA's runtime dependency
 * list at two packages so `npm install` has less to go wrong.
 */
import type { AIProvider, CompletionRequest, CompletionResult } from './provider.js';
import { ProviderError } from './provider.js';

const ENDPOINT = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2023-06-01';
const TIMEOUT_MS = 10 * 60 * 1000;
const MAX_ATTEMPTS = 3;

interface MessagesResponse {
  content?: { type: string; text?: string }[];
  stop_reason?: string;
  error?: { type: string; message: string };
}

export class AnthropicApiProvider implements AIProvider {
  readonly id = 'anthropic-api' as const;
  readonly label = 'Anthropic API';

  constructor(readonly model: string) {}

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) throw new ProviderError('ANTHROPIC_API_KEY is not set.', this.id);

    const body: Record<string, unknown> = {
      model: this.model,
      max_tokens: request.maxTokens ?? 16000,
      system: request.system,
      messages: [{ role: 'user', content: request.prompt }],
      output_config: {
        format: { type: 'json_schema', schema: request.schema },
      },
    };

    // The web-search server tool can't be combined with a forced output format, so
    // research is left to the claude-code provider, which has a real agent loop.
    const text = await this.post(body, request.signal);

    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch (err) {
      throw new ProviderError(
        `the API returned output that wasn't valid JSON: ${err instanceof Error ? err.message : String(err)}`,
        this.id,
      );
    }

    return { data, webSearchUsed: false, model: this.model, raw: text };
  }

  private async post(body: Record<string, unknown>, signal?: AbortSignal): Promise<string> {
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
      const onAbort = () => controller.abort();
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        const response = await fetch(ENDPOINT, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-api-key': process.env.ANTHROPIC_API_KEY!,
            'anthropic-version': API_VERSION,
          },
          body: JSON.stringify(body),
          signal: controller.signal,
        });

        if (!response.ok) {
          const detail = await response.text();
          // 429 and 5xx are worth retrying; everything else is a real problem.
          if ((response.status === 429 || response.status >= 500) && attempt < MAX_ATTEMPTS) {
            lastError = new Error(`HTTP ${response.status}: ${detail.slice(0, 300)}`);
            await sleep(attempt * 2000);
            continue;
          }
          throw new ProviderError(`API request failed (HTTP ${response.status}): ${detail.slice(0, 500)}`, this.id);
        }

        const payload = (await response.json()) as MessagesResponse;
        if (payload.error) throw new ProviderError(`API error: ${payload.error.message}`, this.id);

        if (payload.stop_reason === 'max_tokens') {
          throw new ProviderError(
            'the model hit the output token limit before finishing the question. Try generating fewer tests.',
            this.id,
          );
        }

        const text = (payload.content ?? [])
          .filter((block) => block.type === 'text' && typeof block.text === 'string')
          .map((block) => block.text!)
          .join('');

        if (!text) throw new ProviderError('the API returned an empty response', this.id);
        return text;
      } catch (err) {
        if (err instanceof ProviderError) throw err;
        if (signal?.aborted) throw new ProviderError('generation was cancelled', this.id);

        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt >= MAX_ATTEMPTS) break;
        await sleep(attempt * 2000);
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
      }
    }

    throw new ProviderError(`API request failed after ${MAX_ATTEMPTS} attempts: ${lastError?.message}`, this.id);
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
