/**
 * Result comparison, done in the parent process so there is exactly one
 * implementation of "is this answer correct" regardless of the candidate's language.
 */
import type { CompareOptions } from '../shared/types.js';

const DEFAULT_TOLERANCE = 1e-6;

export function compareValues(actual: unknown, expected: unknown, options: CompareOptions): boolean {
  switch (options.mode) {
    case 'float':
      return deepEqual(actual, expected, options.tolerance ?? DEFAULT_TOLERANCE, false);
    case 'unordered':
      return deepEqual(actual, expected, 0, true);
    case 'exact':
    default:
      return deepEqual(actual, expected, 0, false);
  }
}

function deepEqual(a: unknown, b: unknown, tolerance: number, unordered: boolean): boolean {
  if (a === b) return true;

  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    return tolerance > 0 ? Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(b)) : a === b;
  }

  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    if (!unordered) return a.every((v, i) => deepEqual(v, b[i], tolerance, unordered));

    // Multiset comparison: greedily match each element of `a` to an unused element
    // of `b`. Arrays in these problems are small enough that O(n^2) is fine.
    const used = new Array<boolean>(b.length).fill(false);
    return a.every((v) => {
      const match = b.findIndex((w, j) => !used[j] && deepEqual(v, w, tolerance, unordered));
      if (match === -1) return false;
      used[match] = true;
      return true;
    });
  }

  if (isPlainObject(a) && isPlainObject(b)) {
    const aKeys = Object.keys(a).sort();
    const bKeys = Object.keys(b).sort();
    if (aKeys.length !== bKeys.length || aKeys.some((k, i) => k !== bKeys[i])) return false;
    return aKeys.every((k) => deepEqual(a[k], b[k], tolerance, unordered));
  }

  return false;
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Compact, readable rendering of a value for the results panel. */
export function formatValue(value: unknown, maxLength = 400): string {
  let text: string;
  try {
    text = JSON.stringify(value) ?? String(value);
  } catch {
    text = String(value);
  }
  return text.length > maxLength ? `${text.slice(0, maxLength)}… (truncated)` : text;
}
