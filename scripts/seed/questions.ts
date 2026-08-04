/**
 * Hand-written seed questions.
 *
 * These ship with mockGCA so a fresh install has a playable assessment before anyone
 * spends a token on generation. They also act as the reference for what a good
 * generated question looks like -- the AI generator is shown this shape.
 *
 * Expected values for the big `perf` tests are computed by the builder
 * (`scripts/build-seed.ts`) from the reference solution, after the hand-written
 * example and edge tests have proven that solution correct. Run `npm run seed:build`
 * after editing this file.
 */
import { AUTO, type AuthoredQuestion } from './types.js';

/** Deterministic PRNG so regenerating the bank produces byte-identical files. */
function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function randomInts(count: number, max: number, seed: number, min = 0): number[] {
  const rng = lcg(seed);
  return Array.from({ length: count }, () => min + Math.floor(rng() * (max - min + 1)));
}

/** Open grid with a scattering of walls, always leaving the border row/column clear. */
function randomGrid(rows: number, cols: number, wallRate: number, seed: number): string[] {
  const rng = lcg(seed);
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      if (r === 0 || c === cols - 1) return '.';
      return rng() < wallRate ? '#' : '.';
    }).join(''),
  );
}

export const SEED_QUESTIONS: AuthoredQuestion[] = [
  // -------------------------------------------------------------------------
  // Slot 1 — warm-ups
  // -------------------------------------------------------------------------
  {
    title: 'Normalize Log Whitespace',
    slot: 1,
    difficulty: 'warmup',
    targetMinutes: 6,
    tags: {
      topics: ['strings', 'parsing'],
      patterns: [],
      dataStructures: ['string'],
      complexityTarget: 'O(n)',
      skills: ['edge-cases', 'careful-reading'],
      custom: ['warmup'],
    },
    prompt: {
      markdown: [
        'A log ingester receives message lines that have been mangled by inconsistent formatting.',
        '',
        'Given a line of text, produce a cleaned version in which:',
        '',
        '- every run of one or more whitespace characters is replaced by a single space, and',
        '- there is no leading or trailing whitespace.',
        '',
        'Whitespace means spaces, tabs, and newlines.',
      ].join('\n'),
      examples: [
        { input: ['  user   logged    in '], expected: 'user logged in' },
        { input: ['already clean'], expected: 'already clean', explanation: 'Nothing to change.' },
      ],
      constraints: ['0 <= text.length <= 10^5', 'text contains printable ASCII and whitespace'],
    },
    signature: {
      functionName: 'normalize_whitespace',
      params: [{ name: 'text', type: 'string', description: 'The raw log line.' }],
      returns: { type: 'string', description: 'The cleaned line.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 3000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: ['  user   logged    in '], expected: 'user logged in' },
      { id: 'ex2', kind: 'example', visible: true, input: ['already clean'], expected: 'already clean' },
      { id: 'e1', kind: 'edge', visible: false, input: [''], expected: '' },
      { id: 'e2', kind: 'edge', visible: false, input: ['     '], expected: '' },
      { id: 'e3', kind: 'edge', visible: false, input: ['single'], expected: 'single' },
      { id: 'e4', kind: 'edge', visible: false, input: ['\t tabs \t and \n newlines \n'], expected: 'tabs and newlines' },
      { id: 'e5', kind: 'edge', visible: false, input: [' a '], expected: 'a' },
      { id: 'e6', kind: 'edge', visible: false, input: ['a  b  c'], expected: 'a b c' },
    ],
    referenceSolutions: {
      python: `def normalize_whitespace(text):
    return ' '.join(text.split())
`,
      javascript: `function normalize_whitespace(text) {
  return text.split(/\\s+/).filter(Boolean).join(' ');
}
`,
    },
  },

  {
    title: 'Longest Streak of Identical Readings',
    slot: 1,
    difficulty: 'warmup',
    targetMinutes: 8,
    tags: {
      topics: ['arrays', 'counting'],
      patterns: [],
      dataStructures: ['array'],
      complexityTarget: 'O(n)',
      skills: ['edge-cases', 'off-by-one'],
      custom: ['warmup'],
    },
    prompt: {
      markdown: [
        'A sensor reports a reading once per second. A *streak* is a maximal run of consecutive',
        'seconds in which the reading did not change.',
        '',
        'Given the readings in chronological order, return the length of the longest streak.',
        'If there are no readings, return 0.',
      ].join('\n'),
      examples: [
        { input: [[1, 1, 2, 2, 2, 3]], expected: 3, explanation: 'The run of three 2s is the longest.' },
        { input: [[4, 5, 6]], expected: 1, explanation: 'No value repeats, so every streak has length 1.' },
      ],
      constraints: ['0 <= readings.length <= 10^5', '-10^9 <= readings[i] <= 10^9'],
    },
    signature: {
      functionName: 'longest_streak',
      params: [{ name: 'readings', type: 'int[]', description: 'Readings in chronological order.' }],
      returns: { type: 'int', description: 'Length of the longest streak.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 3000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[1, 1, 2, 2, 2, 3]], expected: 3 },
      { id: 'ex2', kind: 'example', visible: true, input: [[4, 5, 6]], expected: 1 },
      { id: 'e1', kind: 'edge', visible: false, input: [[]], expected: 0 },
      { id: 'e2', kind: 'edge', visible: false, input: [[7]], expected: 1 },
      { id: 'e3', kind: 'edge', visible: false, input: [[9, 9, 9, 9]], expected: 4 },
      { id: 'e4', kind: 'edge', visible: false, input: [[1, 1, 2, 1, 1, 1]], expected: 3 },
      { id: 'e5', kind: 'edge', visible: false, input: [[0, 0, 1, 1]], expected: 2 },
      { id: 'e6', kind: 'edge', visible: false, input: [[-3, -3, -3, 5]], expected: 3 },
    ],
    referenceSolutions: {
      python: `def longest_streak(readings):
    if not readings:
        return 0
    best = run = 1
    for i in range(1, len(readings)):
        run = run + 1 if readings[i] == readings[i - 1] else 1
        if run > best:
            best = run
    return best
`,
      javascript: `function longest_streak(readings) {
  if (readings.length === 0) return 0;
  let best = 1;
  let run = 1;
  for (let i = 1; i < readings.length; i++) {
    run = readings[i] === readings[i - 1] ? run + 1 : 1;
    if (run > best) best = run;
  }
  return best;
}
`,
    },
  },

  // -------------------------------------------------------------------------
  // Slot 2 — straightforward
  // -------------------------------------------------------------------------
  {
    title: 'Duplicate Order Identifiers',
    slot: 2,
    difficulty: 'easy',
    targetMinutes: 12,
    tags: {
      topics: ['hashing', 'counting', 'sorting'],
      patterns: ['frequency-map'],
      dataStructures: ['hashmap', 'counter'],
      complexityTarget: 'O(n log n)',
      skills: ['edge-cases'],
      custom: [],
    },
    prompt: {
      markdown: [
        'An order pipeline is supposed to assign every order a unique identifier, but a retry bug',
        'has caused some identifiers to be issued more than once.',
        '',
        'Given the list of issued identifiers, return every identifier that was issued **more than',
        'once**, in ascending lexicographic order. Each such identifier must appear exactly once in',
        'your result.',
      ].join('\n'),
      examples: [
        { input: [['a7', 'b2', 'a7', 'c9']], expected: ['a7'] },
        {
          input: [['x', 'y', 'x', 'y', 'z']],
          expected: ['x', 'y'],
          explanation: 'Both x and y appear twice; the result is sorted.',
        },
      ],
      constraints: [
        '0 <= ids.length <= 10^5',
        '1 <= ids[i].length <= 20',
        'ids[i] consists of lowercase letters and digits',
      ],
    },
    signature: {
      functionName: 'duplicate_ids',
      params: [{ name: 'ids', type: 'string[]', description: 'Issued identifiers, in issue order.' }],
      returns: { type: 'string[]', description: 'Sorted identifiers that were issued more than once.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 4000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [['a7', 'b2', 'a7', 'c9']], expected: ['a7'] },
      { id: 'ex2', kind: 'example', visible: true, input: [['x', 'y', 'x', 'y', 'z']], expected: ['x', 'y'] },
      { id: 'e1', kind: 'edge', visible: false, input: [[]], expected: [] },
      { id: 'e2', kind: 'edge', visible: false, input: [['solo']], expected: [] },
      { id: 'e3', kind: 'edge', visible: false, input: [['a', 'b', 'c']], expected: [] },
      { id: 'e4', kind: 'edge', visible: false, input: [['q', 'q', 'q', 'q']], expected: ['q'] },
      { id: 'e5', kind: 'edge', visible: false, input: [['b', 'a', 'b', 'a']], expected: ['a', 'b'] },
      { id: 'e6', kind: 'edge', visible: false, input: [['a10', 'a9', 'a10', 'a9']], expected: ['a10', 'a9'] },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        input: [randomInts(8000, 1200, 12345).map((n) => `id${n}`)],
        expected: AUTO,
        timeoutMs: 5000,
      },
    ],
    referenceSolutions: {
      python: `def duplicate_ids(ids):
    counts = {}
    for value in ids:
        counts[value] = counts.get(value, 0) + 1
    return sorted(value for value, count in counts.items() if count > 1)
`,
      javascript: `function duplicate_ids(ids) {
  const counts = new Map();
  for (const value of ids) counts.set(value, (counts.get(value) ?? 0) + 1);
  const out = [];
  for (const [value, count] of counts) if (count > 1) out.push(value);
  return out.sort();
}
`,
    },
  },

  {
    title: 'Detect Booking Conflicts',
    slot: 2,
    difficulty: 'easy',
    targetMinutes: 15,
    tags: {
      topics: ['intervals', 'sorting', 'arrays'],
      patterns: ['sorting-by-key', 'sweep-line'],
      dataStructures: ['array'],
      complexityTarget: 'O(n log n)',
      skills: ['edge-cases', 'careful-reading'],
      custom: [],
    },
    prompt: {
      markdown: [
        'A room booking service stores each reservation as a half-open interval `[start, end)`:',
        'the room is occupied from `start` up to but **not including** `end`.',
        '',
        'Given all reservations for one room, determine whether any two of them overlap.',
        'Two reservations that merely touch (one ends exactly when the next begins) do **not**',
        'overlap.',
        '',
        'Return `true` if at least one pair overlaps, otherwise `false`.',
      ].join('\n'),
      examples: [
        { input: [[[0, 30], [5, 10]]], expected: true, explanation: 'The second booking starts before the first ends.' },
        { input: [[[0, 5], [5, 10]]], expected: false, explanation: 'They touch at 5 but do not overlap.' },
      ],
      constraints: [
        '0 <= bookings.length <= 10^5',
        '0 <= start < end <= 10^9',
        'bookings are given in arbitrary order',
      ],
    },
    signature: {
      functionName: 'has_conflict',
      params: [{ name: 'bookings', type: 'int[][]', description: 'Each entry is a [start, end) pair.' }],
      returns: { type: 'boolean', description: 'True when any two bookings overlap.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 4000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[[0, 30], [5, 10]]], expected: true },
      { id: 'ex2', kind: 'example', visible: true, input: [[[0, 5], [5, 10]]], expected: false },
      { id: 'e1', kind: 'edge', visible: false, input: [[]], expected: false },
      { id: 'e2', kind: 'edge', visible: false, input: [[[1, 2]]], expected: false },
      { id: 'e3', kind: 'edge', visible: false, input: [[[3, 4], [0, 1], [1, 3]]], expected: false },
      { id: 'e4', kind: 'edge', visible: false, input: [[[1, 10], [2, 3], [20, 30]]], expected: true },
      { id: 'e5', kind: 'edge', visible: false, input: [[[5, 6], [0, 100]]], expected: true },
      { id: 'e6', kind: 'edge', visible: false, input: [[[0, 1], [0, 1]]], expected: true },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        // Disjoint back-to-back bookings, shuffled: no conflict, but O(n^2) will not finish.
        input: [
          (() => {
            const pairs = Array.from({ length: 8000 }, (_, i) => [i * 2, i * 2 + 1]);
            const rng = lcg(999);
            for (let i = pairs.length - 1; i > 0; i--) {
              const j = Math.floor(rng() * (i + 1));
              [pairs[i], pairs[j]] = [pairs[j]!, pairs[i]!];
            }
            return pairs;
          })(),
        ],
        expected: AUTO,
        timeoutMs: 5000,
      },
    ],
    referenceSolutions: {
      python: `def has_conflict(bookings):
    ordered = sorted(bookings)
    for i in range(1, len(ordered)):
        if ordered[i][0] < ordered[i - 1][1]:
            return True
    return False
`,
      javascript: `function has_conflict(bookings) {
  const ordered = [...bookings].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  for (let i = 1; i < ordered.length; i++) {
    if (ordered[i][0] < ordered[i - 1][1]) return true;
  }
  return false;
}
`,
    },
  },

  // -------------------------------------------------------------------------
  // Slot 3 — medium
  // -------------------------------------------------------------------------
  {
    title: 'Peak Load Per Window',
    slot: 3,
    difficulty: 'medium',
    targetMinutes: 22,
    tags: {
      topics: ['arrays', 'sliding-window'],
      patterns: ['monotonic-deque', 'sliding-window-fixed'],
      dataStructures: ['deque', 'array'],
      complexityTarget: 'O(n)',
      skills: ['optimization', 'off-by-one', 'edge-cases'],
      custom: [],
    },
    prompt: {
      markdown: [
        'A capacity planner samples the load on a service once per minute. To size the service it',
        'needs the peak load over every window of `k` consecutive minutes.',
        '',
        'Given the per-minute loads and the window size `k`, return an array whose `i`-th element is',
        'the maximum of `loads[i..i+k-1]`.',
        '',
        'If `k` is larger than the number of samples, return an empty array.',
        '',
        'The input can be large, so a solution that rescans each window will be too slow.',
      ].join('\n'),
      examples: [
        {
          input: [[1, 3, -1, -3, 5, 3, 6, 7], 3],
          expected: [3, 3, 5, 5, 6, 7],
          explanation: 'The six windows of size 3 have maxima 3, 3, 5, 5, 6 and 7.',
        },
        { input: [[9, 8, 7], 5], expected: [], explanation: 'The window is wider than the input.' },
      ],
      constraints: ['0 <= loads.length <= 10^5', '1 <= k <= 10^5', '-10^9 <= loads[i] <= 10^9'],
    },
    signature: {
      functionName: 'peak_loads',
      params: [
        { name: 'loads', type: 'int[]', description: 'Per-minute load samples.' },
        { name: 'k', type: 'int', description: 'Window size in minutes.' },
      ],
      returns: { type: 'int[]', description: 'Maximum load in each window, left to right.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 5000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[1, 3, -1, -3, 5, 3, 6, 7], 3], expected: [3, 3, 5, 5, 6, 7] },
      { id: 'ex2', kind: 'example', visible: true, input: [[9, 8, 7], 5], expected: [] },
      { id: 'e1', kind: 'edge', visible: false, input: [[], 1], expected: [] },
      { id: 'e2', kind: 'edge', visible: false, input: [[1], 1], expected: [1] },
      { id: 'e3', kind: 'edge', visible: false, input: [[2, 2, 2], 2], expected: [2, 2] },
      { id: 'e4', kind: 'edge', visible: false, input: [[1, 2, 3, 4], 1], expected: [1, 2, 3, 4] },
      { id: 'e5', kind: 'edge', visible: false, input: [[5, 4, 3, 2, 1], 5], expected: [5] },
      { id: 'e6', kind: 'edge', visible: false, input: [[-5, -2, -8, -1], 2], expected: [-2, -2, -1] },
      { id: 'e7', kind: 'edge', visible: false, input: [[1, 1, 1, 1, 1], 3], expected: [1, 1, 1] },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        // Sized so a rescan-per-window solution takes ~4s while the intended O(n)
        // solution finishes in ~10ms. Note `max(slice)` runs in C, so the window has
        // to be genuinely wide for the naive approach to lose.
        input: [randomInts(60000, 999, 4242), 8000],
        expected: AUTO,
        timeoutMs: 1500,
      },
    ],
    referenceSolutions: {
      python: `from collections import deque


def peak_loads(loads, k):
    if k <= 0 or k > len(loads):
        return []
    window = deque()
    out = []
    for i, value in enumerate(loads):
        while window and loads[window[-1]] <= value:
            window.pop()
        window.append(i)
        if window[0] <= i - k:
            window.popleft()
        if i >= k - 1:
            out.append(loads[window[0]])
    return out
`,
      javascript: `function peak_loads(loads, k) {
  if (k <= 0 || k > loads.length) return [];
  const window = [];
  let head = 0;
  const out = [];
  for (let i = 0; i < loads.length; i++) {
    while (window.length > head && loads[window[window.length - 1]] <= loads[i]) window.pop();
    window.push(i);
    if (window[head] <= i - k) head++;
    if (i >= k - 1) out.push(loads[window[head]]);
  }
  return out;
}
`,
    },
  },

  {
    title: 'Shortest Route Through the Warehouse',
    slot: 3,
    difficulty: 'medium',
    targetMinutes: 22,
    tags: {
      topics: ['graph', 'bfs', 'matrix'],
      patterns: ['grid-traversal'],
      dataStructures: ['queue', 'matrix'],
      complexityTarget: 'O(rows * cols)',
      skills: ['edge-cases', 'state-tracking'],
      custom: [],
    },
    prompt: {
      markdown: [
        'A picking robot moves through a rectangular warehouse floor given as a grid of equal-length',
        'strings. A `.` is open floor and a `#` is a shelf the robot cannot pass through.',
        '',
        'The robot starts at the top-left cell and must reach the bottom-right cell. In one step it',
        'moves to a horizontally or vertically adjacent open cell.',
        '',
        'Return the minimum number of steps required, or `-1` if the destination cannot be reached.',
        'If the start and destination are the same open cell, the answer is 0.',
      ].join('\n'),
      examples: [
        {
          input: [['...', '#.#', '...']],
          expected: 4,
          explanation: 'Down the middle column and across: four moves.',
        },
        { input: [['.#', '#.']], expected: -1, explanation: 'The diagonal is not connected.' },
      ],
      constraints: [
        '1 <= rows, cols <= 300',
        'every row has the same length',
        "each cell is '.' or '#'",
      ],
    },
    signature: {
      functionName: 'min_steps',
      params: [{ name: 'grid', type: 'string[]', description: 'Warehouse rows, top to bottom.' }],
      returns: { type: 'int', description: 'Fewest steps, or -1 if unreachable.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 5000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [['...', '#.#', '...']], expected: 4 },
      { id: 'ex2', kind: 'example', visible: true, input: [['.#', '#.']], expected: -1 },
      { id: 'e1', kind: 'edge', visible: false, input: [['.']], expected: 0 },
      { id: 'e2', kind: 'edge', visible: false, input: [['#']], expected: -1 },
      { id: 'e3', kind: 'edge', visible: false, input: [['..', '..']], expected: 2 },
      { id: 'e4', kind: 'edge', visible: false, input: [['.#.', '...', '.#.']], expected: 4 },
      { id: 'e5', kind: 'edge', visible: false, input: [['....']], expected: 3 },
      { id: 'e6', kind: 'edge', visible: false, input: [['.', '.', '.', '#']], expected: -1 },
      { id: 'e7', kind: 'edge', visible: false, input: [['.#', '..']], expected: 2 },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        input: [randomGrid(300, 300, 0.25, 777)],
        expected: AUTO,
        timeoutMs: 5000,
      },
    ],
    referenceSolutions: {
      python: `from collections import deque


def min_steps(grid):
    if not grid or not grid[0]:
        return -1
    rows, cols = len(grid), len(grid[0])
    if grid[0][0] == '#' or grid[rows - 1][cols - 1] == '#':
        return -1

    seen = [[False] * cols for _ in range(rows)]
    seen[0][0] = True
    queue = deque([(0, 0, 0)])
    while queue:
        r, c, dist = queue.popleft()
        if r == rows - 1 and c == cols - 1:
            return dist
        for dr, dc in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            nr, nc = r + dr, c + dc
            if 0 <= nr < rows and 0 <= nc < cols and not seen[nr][nc] and grid[nr][nc] == '.':
                seen[nr][nc] = True
                queue.append((nr, nc, dist + 1))
    return -1
`,
      javascript: `function min_steps(grid) {
  if (grid.length === 0 || grid[0].length === 0) return -1;
  const rows = grid.length;
  const cols = grid[0].length;
  if (grid[0][0] === '#' || grid[rows - 1][cols - 1] === '#') return -1;

  const seen = new Uint8Array(rows * cols);
  seen[0] = 1;
  const queue = [0];
  const dist = new Int32Array(rows * cols);
  for (let head = 0; head < queue.length; head++) {
    const cell = queue[head];
    const r = Math.floor(cell / cols);
    const c = cell % cols;
    if (r === rows - 1 && c === cols - 1) return dist[cell];
    const moves = [[r + 1, c], [r - 1, c], [r, c + 1], [r, c - 1]];
    for (const [nr, nc] of moves) {
      if (nr < 0 || nr >= rows || nc < 0 || nc >= cols) continue;
      const next = nr * cols + nc;
      if (seen[next] || grid[nr][nc] !== '.') continue;
      seen[next] = 1;
      dist[next] = dist[cell] + 1;
      queue.push(next);
    }
  }
  return -1;
}
`,
    },
  },

  // -------------------------------------------------------------------------
  // Slot 4 — hard
  // -------------------------------------------------------------------------
  {
    title: 'Longest Upgrade Chain',
    slot: 4,
    difficulty: 'hard',
    targetMinutes: 25,
    tags: {
      topics: ['dynamic-programming', 'binary-search', 'arrays'],
      patterns: ['binary-search-on-answer', 'tabulation'],
      dataStructures: ['array'],
      complexityTarget: 'O(n log n)',
      skills: ['optimization', 'complexity-analysis'],
      custom: [],
    },
    prompt: {
      markdown: [
        'A release archive lists version numbers in the order they were published. A rollout plan is',
        'a subsequence of that list whose version numbers are **strictly increasing** — you may skip',
        'any releases, but you must keep the published order.',
        '',
        'Return the length of the longest possible rollout plan.',
        '',
        'The archive can hold tens of thousands of releases, so a solution that compares every pair',
        'of releases will be too slow.',
      ].join('\n'),
      examples: [
        {
          input: [[10, 9, 2, 5, 3, 7, 101, 18]],
          expected: 4,
          explanation: 'For example 2, 3, 7, 101.',
        },
        { input: [[5, 4, 3, 2, 1]], expected: 1, explanation: 'Versions only ever decrease.' },
      ],
      constraints: ['0 <= versions.length <= 10^5', '-10^9 <= versions[i] <= 10^9'],
    },
    signature: {
      functionName: 'longest_upgrade_chain',
      params: [{ name: 'versions', type: 'int[]', description: 'Version numbers in publication order.' }],
      returns: { type: 'int', description: 'Length of the longest strictly increasing subsequence.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 5000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[10, 9, 2, 5, 3, 7, 101, 18]], expected: 4 },
      { id: 'ex2', kind: 'example', visible: true, input: [[5, 4, 3, 2, 1]], expected: 1 },
      { id: 'e1', kind: 'edge', visible: false, input: [[]], expected: 0 },
      { id: 'e2', kind: 'edge', visible: false, input: [[7]], expected: 1 },
      { id: 'e3', kind: 'edge', visible: false, input: [[1, 2, 3, 4]], expected: 4 },
      { id: 'e4', kind: 'edge', visible: false, input: [[2, 2, 2]], expected: 1 },
      { id: 'e5', kind: 'edge', visible: false, input: [[1, 3, 2, 4, 3, 5]], expected: 4 },
      { id: 'e6', kind: 'edge', visible: false, input: [[-5, -4, 0, 3]], expected: 4 },
      { id: 'e7', kind: 'edge', visible: false, input: [[3, 1, 4, 1, 5, 9, 2, 6]], expected: 4 },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        input: [randomInts(20000, 99999, 31337)],
        expected: AUTO,
        timeoutMs: 5000,
      },
    ],
    referenceSolutions: {
      python: `from bisect import bisect_left


def longest_upgrade_chain(versions):
    tails = []
    for value in versions:
        i = bisect_left(tails, value)
        if i == len(tails):
            tails.append(value)
        else:
            tails[i] = value
    return len(tails)
`,
      javascript: `function longest_upgrade_chain(versions) {
  const tails = [];
  for (const value of versions) {
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (tails[mid] < value) lo = mid + 1;
      else hi = mid;
    }
    if (lo === tails.length) tails.push(value);
    else tails[lo] = value;
  }
  return tails.length;
}
`,
    },
  },

  {
    title: 'Balance the Shards',
    slot: 4,
    difficulty: 'hard',
    targetMinutes: 25,
    tags: {
      topics: ['binary-search', 'greedy', 'arrays'],
      patterns: ['binary-search-on-answer', 'greedy-exchange'],
      dataStructures: ['array'],
      complexityTarget: 'O(n log S)',
      skills: ['optimization', 'complexity-analysis', 'edge-cases'],
      custom: [],
    },
    prompt: {
      markdown: [
        'A dataset is stored as an ordered list of blocks, where `sizes[i]` is the size of block `i`.',
        'It must be split across exactly `k` shards. **Order matters**: each shard receives a',
        'contiguous, non-empty run of blocks, and every block goes to exactly one shard.',
        '',
        'The cost of a split is the size of its largest shard. Return the minimum cost achievable',
        'over all valid splits.',
        '',
        'Trying every split is far too slow for the input sizes below.',
      ].join('\n'),
      examples: [
        {
          input: [[7, 2, 5, 10, 8], 2],
          expected: 18,
          explanation: 'Split into [7,2,5] and [10,8]; the larger shard totals 18.',
        },
        {
          input: [[1, 4, 4], 3],
          expected: 4,
          explanation: 'Every block gets its own shard, so the cost is the largest block.',
        },
      ],
      constraints: [
        '1 <= sizes.length <= 10^5',
        '1 <= k <= sizes.length',
        '0 <= sizes[i] <= 10^6',
      ],
    },
    signature: {
      functionName: 'min_largest_shard',
      params: [
        { name: 'sizes', type: 'int[]', description: 'Block sizes in storage order.' },
        { name: 'k', type: 'int', description: 'Exact number of shards.' },
      ],
      returns: { type: 'int', description: 'Smallest possible size of the largest shard.' },
    },
    compare: { mode: 'exact' },
    timeoutMs: 5000,
    tests: [
      { id: 'ex1', kind: 'example', visible: true, input: [[7, 2, 5, 10, 8], 2], expected: 18 },
      { id: 'ex2', kind: 'example', visible: true, input: [[1, 4, 4], 3], expected: 4 },
      { id: 'e1', kind: 'edge', visible: false, input: [[5], 1], expected: 5 },
      { id: 'e2', kind: 'edge', visible: false, input: [[1, 2, 3, 4, 5], 2], expected: 9 },
      { id: 'e3', kind: 'edge', visible: false, input: [[1, 1, 1, 1], 4], expected: 1 },
      { id: 'e4', kind: 'edge', visible: false, input: [[10, 5, 2], 1], expected: 17 },
      { id: 'e5', kind: 'edge', visible: false, input: [[0, 0, 0], 2], expected: 0 },
      { id: 'e6', kind: 'edge', visible: false, input: [[2, 3, 1, 2, 4, 3], 3], expected: 6 },
      { id: 'e7', kind: 'edge', visible: false, input: [[100, 1, 1, 1], 2], expected: 100 },
      {
        id: 'p1',
        kind: 'perf',
        visible: false,
        input: [randomInts(20000, 1000, 24680, 1), 300],
        expected: AUTO,
        timeoutMs: 5000,
      },
    ],
    referenceSolutions: {
      python: `def min_largest_shard(sizes, k):
    lo, hi = max(sizes), sum(sizes)
    while lo < hi:
        mid = (lo + hi) // 2
        shards, current = 1, 0
        for size in sizes:
            if current + size > mid:
                shards += 1
                current = size
            else:
                current += size
        if shards <= k:
            hi = mid
        else:
            lo = mid + 1
    return lo
`,
      javascript: `function min_largest_shard(sizes, k) {
  let lo = 0;
  let hi = 0;
  for (const size of sizes) {
    if (size > lo) lo = size;
    hi += size;
  }
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    let shards = 1;
    let current = 0;
    for (const size of sizes) {
      if (current + size > mid) {
        shards++;
        current = size;
      } else {
        current += size;
      }
    }
    if (shards <= k) hi = mid;
    else lo = mid + 1;
  }
  return lo;
}
`,
    },
  },
];
