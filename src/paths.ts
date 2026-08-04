/**
 * Filesystem layout. Resolved once at startup so every module agrees on where the
 * bank, the packaged seed questions, and the run data live.
 */
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Package root, whether running from `dist/` (published/built) or `src/` (tsx dev).
 * Both layouts put this file exactly two levels below the root.
 */
export function packageRoot(): string {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
}

/** Seed questions shipped with the package. Treated as read-only. */
export function seedQuestionsDir(): string {
  return path.join(packageRoot(), 'questions');
}

/** Built web assets. Absent in dev, where Vite serves the UI instead. */
export function webDistDir(): string {
  return path.join(packageRoot(), 'dist', 'web');
}

/** Per-user state: the working bank, exam sessions, and settings. */
export function defaultDataDir(): string {
  return process.env.MOCKGCA_HOME ?? path.join(homedir(), '.mockgca');
}

export function defaultBankDir(): string {
  return process.env.MOCKGCA_BANK ?? path.join(defaultDataDir(), 'questions');
}

export function examsDir(dataDir: string): string {
  return path.join(dataDir, 'exams');
}

export function settingsFile(dataDir: string): string {
  return path.join(dataDir, 'settings.json');
}

/** Ids are used as filenames, so they must never escape the bank directory. */
export function assertSafeId(id: string): void {
  if (!/^[a-z0-9][a-z0-9._-]{2,127}$/i.test(id) || id.includes('..')) {
    throw new Error(`unsafe question id: ${JSON.stringify(id)}`);
  }
}
