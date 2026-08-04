/**
 * Command-line and environment configuration.
 */
import fs from 'node:fs';
import path from 'node:path';
import { defaultBankDir, defaultDataDir, packageRoot, webDistDir } from './paths.js';
import type { LanguageId } from './shared/types.js';

export type ProviderId = 'claude-code' | 'anthropic-api';

export interface AppConfig {
  version: string;
  host: string;
  port: number;
  dataDir: string;
  bankDir: string;
  webDir: string;
  /** Open the browser once the server is listening. */
  open: boolean;
  /** Fixed exam seed, for reproducing a specific paper. */
  seed?: string;
  durationMinutes?: number;
  defaultLanguage?: LanguageId;
  /** Forces an AI provider instead of auto-detecting. */
  provider?: ProviderId;
  model?: string;
}

export const USAGE = `
mockGCA — a local mock of the General Coding Assessment

Usage
  mockgca [options]

Options
  -p, --port <number>       Port to listen on (default 7878, 0 picks a free one)
      --host <address>      Interface to bind (default 127.0.0.1)
      --bank <dir>          Question bank directory
                            (default ~/.mockgca/questions; use ./questions in a clone)
      --data <dir>          Where exam sessions and settings live (default ~/.mockgca)
      --seed <string>       Fix the exam seed so the same paper is drawn every time
      --duration <minutes>  Exam length (default 70)
      --language <id>       Default language: python | javascript | typescript
      --provider <id>       AI provider: claude-code | anthropic-api (default: auto)
      --model <name>        Model for question generation
      --no-open             Don't open a browser
  -h, --help                Show this help
  -v, --version             Show the version

Environment
  ANTHROPIC_API_KEY   Enables the anthropic-api provider
  MOCKGCA_BANK        Same as --bank
  MOCKGCA_HOME        Same as --data
  MOCKGCA_PYTHON      Path to the Python interpreter to use

Docs: https://github.com/mockgca/mockgca
`;

export function readVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(packageRoot(), 'package.json'), 'utf8');
    return (JSON.parse(raw) as { version?: string }).version ?? '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export class UsageError extends Error {}

export type ParsedArgs =
  | { kind: 'config'; config: AppConfig }
  | { kind: 'help' }
  | { kind: 'version' };

export function parseArgs(argv: string[]): ParsedArgs {
  const config: AppConfig = {
    version: readVersion(),
    host: '127.0.0.1',
    port: Number(process.env.MOCKGCA_PORT ?? 7878),
    dataDir: defaultDataDir(),
    bankDir: defaultBankDir(),
    webDir: webDistDir(),
    open: true,
  };

  const next = (i: number, flag: string): string => {
    const value = argv[i + 1];
    if (value === undefined || value.startsWith('-')) throw new UsageError(`${flag} needs a value`);
    return value;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    switch (arg) {
      case '-h':
      case '--help':
        return { kind: 'help' };
      case '-v':
      case '--version':
        return { kind: 'version' };
      case '-p':
      case '--port':
        config.port = Number(next(i++, arg));
        if (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535) {
          throw new UsageError(`invalid port: ${argv[i]}`);
        }
        break;
      case '--host':
        config.host = next(i++, arg);
        break;
      case '--bank':
        config.bankDir = path.resolve(next(i++, arg));
        break;
      case '--data':
        config.dataDir = path.resolve(next(i++, arg));
        break;
      case '--seed':
        config.seed = next(i++, arg);
        break;
      case '--duration':
        config.durationMinutes = Number(next(i++, arg));
        if (!Number.isFinite(config.durationMinutes) || config.durationMinutes <= 0) {
          throw new UsageError('--duration must be a positive number of minutes');
        }
        break;
      case '--language':
        config.defaultLanguage = next(i++, arg) as LanguageId;
        break;
      case '--provider': {
        const value = next(i++, arg);
        if (value !== 'claude-code' && value !== 'anthropic-api') {
          throw new UsageError(`unknown provider: ${value}`);
        }
        config.provider = value;
        break;
      }
      case '--model':
        config.model = next(i++, arg);
        break;
      case '--no-open':
        config.open = false;
        break;
      case '--dev':
        // Used by `npm run dev`; the UI is served by Vite in that mode.
        config.open = false;
        break;
      default:
        throw new UsageError(`unknown option: ${arg}`);
    }
  }

  // --bank defaults to the per-user bank, but --data should move it too.
  if (!process.env.MOCKGCA_BANK && config.dataDir !== defaultDataDir() && config.bankDir === defaultBankDir()) {
    config.bankDir = path.join(config.dataDir, 'questions');
  }

  return { kind: 'config', config };
}
