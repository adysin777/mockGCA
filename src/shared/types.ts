/**
 * Core domain types for mockGCA, shared by the server and the web UI.
 *
 * This file must stay dependency-free: the web bundle imports it directly via the
 * `@shared` alias, and the server imports it from plain Node ESM.
 */

// ---------------------------------------------------------------------------
// Question bank
// ---------------------------------------------------------------------------

/** Position in the assessment. The real GCA ramps difficulty across four slots. */
export type Slot = 1 | 2 | 3 | 4;

export const SLOTS: readonly Slot[] = [1, 2, 3, 4];

export type Difficulty = 'warmup' | 'easy' | 'medium' | 'hard';

/** Difficulty each slot is expected to hold, mirroring the real assessment. */
export const SLOT_PROFILE: Record<Slot, { difficulty: Difficulty; targetMinutes: number; blurb: string }> = {
  1: { difficulty: 'warmup', targetMinutes: 8, blurb: 'Warm-up: a loop or two, light string/array work.' },
  2: { difficulty: 'easy', targetMinutes: 15, blurb: 'Straightforward: hash maps, counting, sorting.' },
  3: { difficulty: 'medium', targetMinutes: 22, blurb: 'Medium: binary search, BFS/DFS, basic DP, two pointers.' },
  4: { difficulty: 'hard', targetMinutes: 25, blurb: 'Hard: advanced DP, graphs, non-obvious optimization.' },
};

export type QuestionStatus = 'draft' | 'validated' | 'retired';

export type QuestionSource = 'handwritten' | 'ai-generated' | 'imported';

export type TestKind = 'example' | 'edge' | 'perf';

export type LanguageId = 'python' | 'javascript' | 'typescript' | 'cpp';

/**
 * Value types usable in a question signature. Deliberately small: it only has to
 * cover what GCA-style problems actually pass around, and every harness must be
 * able to render each one.
 */
export type ValueType =
  | 'int'
  | 'float'
  | 'string'
  | 'boolean'
  | 'int[]'
  | 'float[]'
  | 'string[]'
  | 'boolean[]'
  | 'int[][]'
  | 'string[][]'
  | 'any';

/** Controlled tag vocabularies. Unknown tags are demoted to `custom` on import. */
export const TOPICS = [
  'arrays', 'strings', 'hashing', 'sorting', 'searching', 'two-pointers',
  'sliding-window', 'prefix-sum', 'stack', 'queue', 'linked-list', 'tree',
  'graph', 'bfs', 'dfs', 'recursion', 'backtracking', 'greedy',
  'dynamic-programming', 'binary-search', 'math', 'bit-manipulation', 'matrix',
  'intervals', 'heap', 'simulation', 'parsing', 'counting', 'set-operations',
  'data-processing', 'geometry', 'string-matching',
] as const;

export const PATTERNS = [
  'monotonic-stack', 'monotonic-deque', 'frequency-map', 'sliding-window-fixed',
  'sliding-window-variable', 'fast-slow-pointers', 'union-find', 'topological-sort',
  'memoization', 'tabulation', 'divide-and-conquer', 'sweep-line',
  'in-place-mutation', 'state-machine', 'grid-traversal', 'prefix-aggregate',
  'two-heaps', 'binary-search-on-answer', 'hash-set-dedupe', 'sorting-by-key',
  'cycle-detection', 'interval-merge', 'digit-manipulation', 'greedy-exchange',
] as const;

export const DATA_STRUCTURES = [
  'array', 'string', 'hashmap', 'hashset', 'stack', 'queue', 'deque', 'heap',
  'tree', 'graph', 'matrix', 'linked-list', 'trie', 'union-find', 'counter',
] as const;

export const SKILLS = [
  'edge-cases', 'optimization', 'off-by-one', 'input-parsing', 'careful-reading',
  'state-tracking', 'overflow-awareness', 'complexity-analysis', 'tie-breaking',
  'multi-step-logic',
] as const;

export type Topic = (typeof TOPICS)[number];
export type Pattern = (typeof PATTERNS)[number];
export type DataStructure = (typeof DATA_STRUCTURES)[number];
export type Skill = (typeof SKILLS)[number];

/**
 * Structured tags. Everything here is indexed so the bank stays filterable as it
 * grows, and so a generated question can be told apart from a handwritten one.
 */
export interface QuestionTags {
  topics: Topic[];
  patterns: Pattern[];
  dataStructures: DataStructure[];
  /** Big-O the intended solution should hit, e.g. "O(n log n)". */
  complexityTarget: string;
  skills: Skill[];
  /** Free-form escape hatch for tags outside the controlled vocabulary. */
  custom: string[];
}

export interface QuestionExample {
  /** Positional arguments, matching `signature.params`. */
  input: unknown[];
  expected: unknown;
  explanation?: string;
}

export interface QuestionParam {
  name: string;
  type: ValueType;
  description?: string;
}

export interface QuestionSignature {
  functionName: string;
  params: QuestionParam[];
  returns: { type: ValueType; description?: string };
}

export interface TestCase {
  id: string;
  kind: TestKind;
  /** Visible tests are shown in the exam UI; hidden ones only in the report. */
  visible: boolean;
  input: unknown[];
  expected: unknown;
  explanation?: string;
  /** Overrides the question-level timeout; used by `perf` tests. */
  timeoutMs?: number;
  /**
   * Set on large `perf` tests whose expected output can't be worked out by hand.
   * mockGCA fills `expected` from the reference solution, but only *after* the
   * hand-computed tests have proven that solution correct. Cleared once filled.
   */
  expectedFromReference?: boolean;
}

export type CompareMode =
  /** Deep structural equality. */
  | 'exact'
  /** Arrays compared as multisets (order-insensitive), recursively. */
  | 'unordered'
  /** Numbers compared within `tolerance`. */
  | 'float';

export interface CompareOptions {
  mode: CompareMode;
  tolerance?: number;
}

export interface QuestionPrompt {
  /** Problem statement, markdown. Should not restate the examples. */
  markdown: string;
  examples: QuestionExample[];
  /** Input bounds, e.g. "1 <= n <= 10^5". */
  constraints: string[];
}

export interface NoveltyCheck {
  nearestId: string | null;
  /** 0 = unrelated, 1 = identical. Jaccard over normalized statement tokens. */
  similarity: number;
}

export interface QuestionProvenance {
  source: QuestionSource;
  /** Which AI path produced it, when source is 'ai-generated'. */
  provider?: 'claude-code' | 'anthropic-api';
  model?: string;
  generatedAt?: string;
  /** Lets us retire questions from a prompt revision that turned out weak. */
  promptVersion?: string;
  webSearchUsed?: boolean;
  /** URLs or archetype names the generator drew on. */
  inspiration?: string[];
  noveltyCheck?: NoveltyCheck;
  author?: string;
  notes?: string;
}

export interface QuestionValidation {
  validatedAt?: string;
  /** Languages whose reference solution was run against every test and passed. */
  languagesVerified: LanguageId[];
  refSolutionPassesAll: boolean;
  /** Populated when validation failed, so drafts are debuggable in the UI. */
  failures?: string[];
}

export interface QuestionStats {
  timesServed: number;
  /** Mean best-submission pass rate across finished exams that served it. */
  avgPassRate: number | null;
}

export interface Question {
  id: string;
  schemaVersion: 1;
  title: string;
  slot: Slot;
  difficulty: Difficulty;
  targetMinutes: number;
  tags: QuestionTags;
  prompt: QuestionPrompt;
  signature: QuestionSignature;
  compare: CompareOptions;
  tests: TestCase[];
  /** Per-test wall-clock budget; `perf` tests may override it. */
  timeoutMs: number;
  /** At least one is required. Keyed by language. */
  referenceSolutions: Partial<Record<LanguageId, string>>;
  /** Optional per-language starter code; generated from the signature otherwise. */
  starterCode?: Partial<Record<LanguageId, string>>;
  status: QuestionStatus;
  provenance: QuestionProvenance;
  validation: QuestionValidation;
  stats: QuestionStats;
  createdAt: string;
  updatedAt: string;
}

/** Lightweight row used by the bank browser and the selector; no code or tests. */
export interface QuestionIndexEntry {
  id: string;
  title: string;
  slot: Slot;
  difficulty: Difficulty;
  targetMinutes: number;
  status: QuestionStatus;
  source: QuestionSource;
  topics: Topic[];
  patterns: Pattern[];
  dataStructures: DataStructure[];
  skills: Skill[];
  complexityTarget: string;
  custom: string[];
  testCount: number;
  languages: LanguageId[];
  createdAt: string;
  updatedAt: string;
}

export interface BankIndex {
  schemaVersion: 1;
  generatedAt: string;
  questions: QuestionIndexEntry[];
}

// ---------------------------------------------------------------------------
// Execution
// ---------------------------------------------------------------------------

export type TestStatus = 'passed' | 'failed' | 'error' | 'timeout';

export interface TestResult {
  testId: string;
  kind: TestKind;
  visible: boolean;
  status: TestStatus;
  durationMs: number;
  /** Only populated for visible tests, or for any test in the post-exam report. */
  input?: unknown[];
  expected?: unknown;
  actual?: unknown;
  stderr?: string;
}

export interface RunOutcome {
  /** False when the submission failed to compile or the harness itself broke. */
  ok: boolean;
  /** Compile/syntax error text, shown verbatim to the candidate. */
  compileError?: string;
  results: TestResult[];
  passed: number;
  total: number;
  passRate: number;
  durationMs: number;
}

// ---------------------------------------------------------------------------
// Exam
// ---------------------------------------------------------------------------

export interface Submission {
  at: string;
  language: LanguageId;
  code: string;
  passed: number;
  total: number;
  passRate: number;
  results: TestResult[];
}

export interface ExamQuestionState {
  slot: Slot;
  questionId: string;
  language: LanguageId;
  /** Current editor buffer, autosaved. */
  code: string;
  /** Every submit, newest last. The best one is what scores. */
  submissions: Submission[];
  /** Accumulated focus time, used for the per-question timing report. */
  timeSpentMs: number;
}

export type ExamStatus = 'active' | 'finished' | 'expired';

export interface ExamSession {
  id: string;
  createdAt: string;
  startedAt: string;
  /** Set when submitted or when the clock runs out. */
  endedAt?: string;
  status: ExamStatus;
  /** Total wall clock, default 70 minutes. */
  durationMs: number;
  /** RNG seed used to pick the questions; sharing it reproduces the exam. */
  seed: string;
  defaultLanguage: LanguageId;
  questions: ExamQuestionState[];
}

// ---------------------------------------------------------------------------
// Scoring
// ---------------------------------------------------------------------------

export const SCORE_MIN = 200;
export const SCORE_MAX = 600;

export type ScoreTier = 'below' | 'borderline' | 'solid' | 'competitive' | 'elite';

export interface QuestionScore {
  slot: Slot;
  questionId: string;
  title: string;
  difficulty: Difficulty;
  /** Best submission's pass rate; 0 when nothing was submitted. */
  passRate: number;
  passed: number;
  total: number;
  attempts: number;
  timeSpentMs: number;
  /** Contribution to the final score, in points. */
  points: number;
  topics: Topic[];
}

export interface TopicBreakdown {
  topic: Topic;
  /** Mean pass rate across scored questions carrying this topic. */
  passRate: number;
  questionCount: number;
}

export interface ScoreReport {
  score: number;
  tier: ScoreTier;
  /** Unweighted mean pass rate across the four slots, 0..1. */
  raw: number;
  questions: QuestionScore[];
  topicBreakdown: TopicBreakdown[];
  totalTimeMs: number;
  solvedFully: number;
  attempted: number;
}
