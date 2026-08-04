/**
 * Language adapters and runtime detection.
 *
 * mockGCA runs candidate code against whatever runtimes are already installed on the
 * machine, so the language picker only ever offers languages that will actually work.
 */
import { spawn } from 'node:child_process';
import type { LanguageId, Question, ValueType } from '../shared/types.js';
import { javascriptHarness, pythonHarness } from './harness.js';

export interface DetectedRuntime {
  command: string;
  /** Extra args that must precede the script path, e.g. type-stripping flags. */
  prefixArgs: string[];
  version: string;
}

export interface LanguageAdapter {
  id: LanguageId;
  label: string;
  /** Monaco language id for syntax highlighting. */
  monacoLanguage: string;
  /** Name of the generated file holding candidate code + harness. */
  fileName: string;
  detect(): Promise<DetectedRuntime | null>;
  /** Candidate code first (line numbers preserved), harness appended. */
  buildSource(userCode: string, question: Question): string;
  starterCode(question: Question): string;
}

// ---------------------------------------------------------------------------
// Type rendering
// ---------------------------------------------------------------------------

const TS_TYPES: Record<ValueType, string> = {
  int: 'number',
  float: 'number',
  string: 'string',
  boolean: 'boolean',
  'int[]': 'number[]',
  'float[]': 'number[]',
  'string[]': 'string[]',
  'boolean[]': 'boolean[]',
  'int[][]': 'number[][]',
  'string[][]': 'string[][]',
  any: 'any',
};

const PY_TYPES: Record<ValueType, string> = {
  int: 'int',
  float: 'float',
  string: 'str',
  boolean: 'bool',
  'int[]': 'list[int]',
  'float[]': 'list[float]',
  'string[]': 'list[str]',
  'boolean[]': 'list[bool]',
  'int[][]': 'list[list[int]]',
  'string[][]': 'list[list[str]]',
  any: 'object',
};

// ---------------------------------------------------------------------------
// Runtime probing
// ---------------------------------------------------------------------------

/** Runs `command --version` and returns its output, or null if it isn't runnable. */
async function probe(command: string, args: string[] = ['--version'], timeoutMs = 5000): Promise<string | null> {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(command, args, { stdio: ['ignore', 'pipe', 'pipe'], shell: false });
    } catch {
      resolve(null);
      return;
    }

    let output = '';
    const done = (value: string | null) => {
      clearTimeout(timer);
      child.removeAllListeners();
      try {
        child.kill();
      } catch {
        /* already gone */
      }
      resolve(value);
    };

    const timer = setTimeout(() => done(null), timeoutMs);
    child.stdout?.on('data', (d) => (output += d.toString()));
    child.stderr?.on('data', (d) => (output += d.toString()));
    child.on('error', () => done(null));
    child.on('close', (code) => done(code === 0 ? output.trim() : null));
  });
}

/** Python goes by several names depending on platform and installer. */
async function detectPython(): Promise<DetectedRuntime | null> {
  const candidates = process.env.MOCKGCA_PYTHON
    ? [{ command: process.env.MOCKGCA_PYTHON, prefixArgs: [] as string[] }]
    : [
        { command: 'python3', prefixArgs: [] as string[] },
        { command: 'python', prefixArgs: [] as string[] },
        { command: 'py', prefixArgs: ['-3'] },
      ];

  for (const candidate of candidates) {
    const version = await probe(candidate.command, [...candidate.prefixArgs, '--version']);
    // `python` on some systems is Python 2, which the harness does not support.
    if (version && !/^Python 2\./.test(version)) {
      return { command: candidate.command, prefixArgs: candidate.prefixArgs, version: version.replace(/\s+/g, ' ') };
    }
  }
  return null;
}

function nodeVersionAtLeast(major: number, minor: number): boolean {
  const [maj = 0, min = 0] = process.versions.node.split('.').map(Number);
  return maj > major || (maj === major && min >= minor);
}

// ---------------------------------------------------------------------------
// Adapters
// ---------------------------------------------------------------------------

const python: LanguageAdapter = {
  id: 'python',
  label: 'Python 3',
  monacoLanguage: 'python',
  fileName: 'solution.py',
  detect: detectPython,
  buildSource: (userCode, question) => `${userCode}\n${pythonHarness(question.signature.functionName)}`,
  starterCode: (question) => {
    const params = question.signature.params.map((p) => `${p.name}: ${PY_TYPES[p.type]}`).join(', ');
    const docs = question.signature.params
      .map((p) => `        ${p.name}: ${p.description ?? PY_TYPES[p.type]}`)
      .join('\n');
    return [
      `def ${question.signature.functionName}(${params}) -> ${PY_TYPES[question.signature.returns.type]}:`,
      '    """',
      '    Args:',
      docs,
      `    Returns:`,
      `        ${question.signature.returns.description ?? PY_TYPES[question.signature.returns.type]}`,
      '    """',
      '    # Write your solution here',
      '    pass',
      '',
    ].join('\n');
  },
};

const javascript: LanguageAdapter = {
  id: 'javascript',
  label: 'JavaScript (Node)',
  monacoLanguage: 'javascript',
  fileName: 'solution.js',
  detect: async () => ({ command: process.execPath, prefixArgs: [], version: `Node ${process.versions.node}` }),
  buildSource: (userCode, question) => `${userCode}\n${javascriptHarness(question.signature.functionName)}`,
  starterCode: (question) => {
    const jsdoc = question.signature.params
      .map((p) => ` * @param {${TS_TYPES[p.type]}} ${p.name}${p.description ? ` - ${p.description}` : ''}`)
      .join('\n');
    return [
      '/**',
      jsdoc,
      ` * @returns {${TS_TYPES[question.signature.returns.type]}}`,
      ' */',
      `function ${question.signature.functionName}(${question.signature.params.map((p) => p.name).join(', ')}) {`,
      '  // Write your solution here',
      '}',
      '',
    ].join('\n');
  },
};

const typescript: LanguageAdapter = {
  id: 'typescript',
  label: 'TypeScript',
  monacoLanguage: 'typescript',
  fileName: 'solution.ts',
  detect: async () => {
    // Node strips types natively from 22.6 onward; unflagged from 23.6.
    if (!nodeVersionAtLeast(22, 6)) return null;
    const prefixArgs = nodeVersionAtLeast(23, 6) ? [] : ['--experimental-strip-types'];
    return { command: process.execPath, prefixArgs, version: `Node ${process.versions.node}` };
  },
  buildSource: (userCode, question) => `${userCode}\n${javascriptHarness(question.signature.functionName)}`,
  starterCode: (question) => {
    const params = question.signature.params.map((p) => `${p.name}: ${TS_TYPES[p.type]}`).join(', ');
    return [
      `function ${question.signature.functionName}(${params}): ${TS_TYPES[question.signature.returns.type]} {`,
      '  // Write your solution here',
      '}',
      '',
    ].join('\n');
  },
};

const ADAPTERS: LanguageAdapter[] = [python, javascript, typescript];

export function getAdapter(id: LanguageId): LanguageAdapter {
  const adapter = ADAPTERS.find((a) => a.id === id);
  if (!adapter) throw new Error(`unsupported language: ${id}`);
  return adapter;
}

export interface AvailableLanguage {
  id: LanguageId;
  label: string;
  monacoLanguage: string;
  version: string;
}

let cachedRuntimes: Map<LanguageId, DetectedRuntime> | null = null;

/** Probes every adapter once per process; results are cached. */
export async function detectRuntimes(force = false): Promise<Map<LanguageId, DetectedRuntime>> {
  if (cachedRuntimes && !force) return cachedRuntimes;
  const found = new Map<LanguageId, DetectedRuntime>();
  await Promise.all(
    ADAPTERS.map(async (adapter) => {
      const runtime = await adapter.detect();
      if (runtime) found.set(adapter.id, runtime);
    }),
  );
  cachedRuntimes = found;
  return found;
}

export async function availableLanguages(): Promise<AvailableLanguage[]> {
  const runtimes = await detectRuntimes();
  return ADAPTERS.filter((a) => runtimes.has(a.id)).map((a) => ({
    id: a.id,
    label: a.label,
    monacoLanguage: a.monacoLanguage,
    version: runtimes.get(a.id)!.version,
  }));
}

/** Starter buffer for a question: the author's own stub if provided, else generated. */
export function starterCodeFor(question: Question, language: LanguageId): string {
  return question.starterCode?.[language] ?? getAdapter(language).starterCode(question);
}
