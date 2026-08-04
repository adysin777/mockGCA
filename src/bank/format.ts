/**
 * JSON formatting for question files.
 *
 * Plain `JSON.stringify(q, null, 2)` puts every element of a 40,000-item test input on
 * its own line, which turns a 300 KB question into a 1 MB file and makes diffs
 * unreadable. This keeps the object structure indented and readable while packing
 * arrays of primitives onto wrapped lines.
 */

const WRAP_COLUMN = 100;

export function formatQuestionJson(value: unknown): string {
  return `${format(value, 0)}\n`;
}

function format(value: unknown, indent: number): string {
  const pad = ' '.repeat(indent);
  const padInner = ' '.repeat(indent + 2);

  if (Array.isArray(value)) {
    if (value.length === 0) return '[]';
    if (value.every(isPrimitive)) return formatPrimitiveArray(value, indent);
    const items = value.map((item) => padInner + format(item, indent + 2));
    return `[\n${items.join(',\n')}\n${pad}]`;
  }

  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (entries.length === 0) return '{}';
    const items = entries.map(([key, v]) => `${padInner}${JSON.stringify(key)}: ${format(v, indent + 2)}`);
    return `{\n${items.join(',\n')}\n${pad}}`;
  }

  return JSON.stringify(value) ?? 'null';
}

function isPrimitive(value: unknown): boolean {
  return value === null || (typeof value !== 'object' && typeof value !== 'function');
}

/** One line if it fits, otherwise wrapped at WRAP_COLUMN so diffs stay line-oriented. */
function formatPrimitiveArray(items: unknown[], indent: number): string {
  const parts = items.map((item) => JSON.stringify(item) ?? 'null');
  const singleLine = `[${parts.join(', ')}]`;
  if (indent + singleLine.length <= WRAP_COLUMN) return singleLine;

  const padInner = ' '.repeat(indent + 2);
  const lines: string[] = [];
  let current = '';
  for (const part of parts) {
    const candidate = current === '' ? part : `${current}, ${part}`;
    if (padInner.length + candidate.length > WRAP_COLUMN && current !== '') {
      lines.push(padInner + current + ',');
      current = part;
    } else {
      current = candidate;
    }
  }
  if (current !== '') lines.push(padInner + current);

  return `[\n${lines.join('\n')}\n${' '.repeat(indent)}]`;
}
