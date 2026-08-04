#!/usr/bin/env node
// Runs automatically on `npm install` from a git clone, and on `npm publish`.
// It builds dist/ so that a fresh clone is immediately runnable with `npm start`.
//
// It deliberately does nothing when the build toolchain isn't present -- that's the
// case for a production install (`npm install --omit=dev`) and for consumers who
// installed the published tarball, which already ships a prebuilt dist/.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

if (process.env.MOCKGCA_SKIP_PREPARE) {
  process.exit(0);
}

try {
  require.resolve('vite');
} catch {
  // No dev dependencies -> nothing to build. Not an error.
  process.exit(0);
}

const result = spawnSync('npm', ['run', 'build'], {
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

process.exit(result.status ?? 1);
