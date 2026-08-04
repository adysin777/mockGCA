/**
 * Minimal static file serving for the built UI.
 *
 * Hand-rolled rather than pulling in @fastify/static: the surface is one local
 * directory of build output, and every dependency avoided is one fewer way for
 * `npm install` to fail on someone's machine.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json; charset=utf-8',
};

const MISSING_BUILD_PAGE = `<!doctype html>
<html><head><meta charset="utf-8"><title>mockGCA</title>
<style>body{font:16px/1.6 system-ui,sans-serif;max-width:38rem;margin:15vh auto;padding:0 1.5rem;color:#1a1a1a}
code{background:#f1f1f1;padding:.15em .4em;border-radius:4px}</style></head>
<body><h1>The UI hasn't been built yet</h1>
<p>The API is running, but <code>dist/web</code> is missing. Build it with:</p>
<p><code>npm run build</code></p>
<p>Or run the dev server with hot reload in a second terminal:</p>
<p><code>npm run dev:web</code></p>
</body></html>`;

export async function registerStatic(app: FastifyInstance, webDir: string): Promise<void> {
  const hasBuild = await fs
    .stat(path.join(webDir, 'index.html'))
    .then(() => true)
    .catch(() => false);

  app.get('/*', async (request, reply) => {
    if (!hasBuild) {
      return reply.type('text/html; charset=utf-8').send(MISSING_BUILD_PAGE);
    }

    const requested = decodeURIComponent(new URL(request.url, 'http://localhost').pathname);
    const resolved = path.resolve(webDir, `.${path.posix.normalize(requested)}`);

    // Never serve outside the build directory, whatever the URL claims.
    if (resolved !== webDir && !resolved.startsWith(webDir + path.sep)) {
      return reply.code(403).send({ error: 'forbidden' });
    }

    const file = await readIfFile(resolved);
    if (file) {
      const type = CONTENT_TYPES[path.extname(resolved).toLowerCase()] ?? 'application/octet-stream';
      // Vite emits content-hashed asset names, so they're safe to cache hard.
      const cacheable = resolved.includes(`${path.sep}assets${path.sep}`);
      return reply
        .type(type)
        .header('cache-control', cacheable ? 'public, max-age=31536000, immutable' : 'no-cache')
        .send(file);
    }

    // Single-page app: unknown paths fall back to the shell.
    const index = await readIfFile(path.join(webDir, 'index.html'));
    if (!index) return reply.code(404).send({ error: 'not found' });
    return reply.type('text/html; charset=utf-8').header('cache-control', 'no-cache').send(index);
  });
}

async function readIfFile(file: string): Promise<Buffer | null> {
  try {
    const stats = await fs.stat(file);
    if (!stats.isFile()) return null;
    return await fs.readFile(file);
  } catch {
    return null;
  }
}
