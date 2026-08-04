import { describe, expect, it } from 'vitest';
import { compareValues } from './compare.js';

const exact = { mode: 'exact' } as const;
const unordered = { mode: 'unordered' } as const;

describe('compareValues — exact', () => {
  it.each([
    [1, 1, true],
    [1, 2, false],
    ['a', 'a', true],
    [true, true, true],
    [null, null, true],
    [[1, 2, 3], [1, 2, 3], true],
    [[1, 2, 3], [3, 2, 1], false],
    [[], [], true],
    [[[1, 2], [3]], [[1, 2], [3]], true],
    [{ a: 1, b: 2 }, { b: 2, a: 1 }, true],
    [{ a: 1 }, { a: 1, b: 2 }, false],
  ])('compares %j with %j', (a, b, expected) => {
    expect(compareValues(a, b, exact)).toBe(expected);
  });

  it('does not treat a number as its string form', () => {
    expect(compareValues(1, '1', exact)).toBe(false);
  });

  it('does not treat null as 0 or false', () => {
    expect(compareValues(null, 0, exact)).toBe(false);
    expect(compareValues(false, null, exact)).toBe(false);
  });

  it('rejects a length mismatch even when the prefix matches', () => {
    expect(compareValues([1, 2], [1, 2, 3], exact)).toBe(false);
  });
});

describe('compareValues — unordered', () => {
  it('ignores order at the top level', () => {
    expect(compareValues([3, 1, 2], [1, 2, 3], unordered)).toBe(true);
  });

  it('still requires the same multiset, not just the same set', () => {
    expect(compareValues([1, 1, 2], [1, 2, 2], unordered)).toBe(false);
    expect(compareValues([1, 1, 2], [1, 2], unordered)).toBe(false);
  });

  it('works on nested arrays', () => {
    expect(compareValues([[2, 1], [3]], [[3], [1, 2]], unordered)).toBe(true);
  });

  it('handles duplicates of equal sub-arrays', () => {
    expect(compareValues([[1], [1]], [[1], [1]], unordered)).toBe(true);
    expect(compareValues([[1], [1]], [[1], [2]], unordered)).toBe(false);
  });
});

describe('compareValues — float', () => {
  const float = { mode: 'float', tolerance: 1e-6 } as const;

  it('accepts values within tolerance', () => {
    expect(compareValues(0.1 + 0.2, 0.3, float)).toBe(true);
  });

  it('rejects values outside tolerance', () => {
    expect(compareValues(1.0, 1.01, float)).toBe(false);
  });

  it('scales tolerance with magnitude', () => {
    expect(compareValues(1_000_000.0001, 1_000_000, float)).toBe(true);
  });

  it('compares inside arrays', () => {
    expect(compareValues([1.0000001, 2], [1, 2], float)).toBe(true);
  });

  it('treats NaN as equal to NaN, which JSON round-trips as null', () => {
    expect(compareValues(Number.NaN, Number.NaN, float)).toBe(true);
  });
});
