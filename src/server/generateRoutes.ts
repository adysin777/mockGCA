/**
 * Routes for AI question generation.
 *
 * `POST /api/generate` streams newline-delimited JSON events as the pipeline runs, so
 * the UI can show each stage live. It's a POST (not EventSource) because the request
 * carries options; the client reads the response body as a stream.
 */
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { generateQuestions } from '../ai/generate.js';
import { NoProviderError, ProviderError, createProvider, describeProviders } from '../ai/provider.js';
import { availableLanguages } from '../exec/languages.js';
import type { Slot } from '../shared/types.js';
import type { AppContext } from './app.js';

const generateBody = z.object({
  count: z.number().int().min(1).max(20).default(1),
  slots: z.array(z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)])).default([1, 2, 3, 4]),
  topicsEmphasize: z.array(z.string().max(40)).max(10).optional(),
  topicsAvoid: z.array(z.string().max(40)).max(10).optional(),
  allowWebSearch: z.boolean().default(false),
  provider: z.enum(['claude-code', 'anthropic-api']).optional(),
});

export async function registerGenerateRoutes(app: FastifyInstance, context: AppContext): Promise<void> {
  const { config, bank } = context;

  app.get('/api/generate/providers', async () => ({
    providers: await describeProviders(config),
    configured: config.provider ?? null,
  }));

  app.post('/api/generate', async (request, reply) => {
    const body = generateBody.parse(request.body ?? {});

    let provider;
    try {
      provider = await createProvider({ ...config, ...(body.provider ? { provider: body.provider } : {}) });
    } catch (err) {
      if (err instanceof NoProviderError || err instanceof ProviderError) {
        return reply.code(503).send({ error: err.message });
      }
      throw err;
    }

    const languages = (await availableLanguages()).map((l) => l.id);
    if (languages.length === 0) {
      return reply.code(503).send({
        error: 'No language runtime was found, so generated questions could not be verified. Install Python 3.',
      });
    }

    // Abort the (potentially minutes-long) provider call if the user navigates away.
    const controller = new AbortController();
    request.raw.on('close', () => {
      if (!request.raw.readableEnded) controller.abort();
    });

    reply.raw.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no',
    });

    const write = (event: unknown): void => {
      if (!reply.raw.writableEnded) reply.raw.write(`${JSON.stringify(event)}\n`);
    };

    try {
      const events = generateQuestions(bank, provider, languages, {
        count: body.count,
        slots: body.slots as Slot[],
        ...(body.topicsEmphasize?.length ? { topicsEmphasize: body.topicsEmphasize } : {}),
        ...(body.topicsAvoid?.length ? { topicsAvoid: body.topicsAvoid } : {}),
        allowWebSearch: body.allowWebSearch,
        signal: controller.signal,
      });

      for await (const event of events) {
        write(event);
      }
    } catch (err) {
      write({ type: 'failed', index: -1, message: err instanceof Error ? err.message : String(err) });
    } finally {
      if (!reply.raw.writableEnded) reply.raw.end();
    }

    return reply;
  });
}
