/**
 * Per-language test harnesses.
 *
 * The candidate's code is placed *first* in the generated file and the harness is
 * appended, so any traceback line number the candidate sees matches what they wrote.
 * Every harness identifier is `__mockgca_`-prefixed to avoid colliding with their code.
 *
 * The harness speaks a tiny line protocol on stdout, each line prefixed with MARKER:
 *   {"t":"ready"}                                  harness loaded, function found
 *   {"t":"loaderror","error":...}                  the function is missing
 *   {"t":"start","id":...}                         about to run a test
 *   {"t":"result","id":...,"value":...,"ms":...}   test returned
 *   {"t":"error","id":...,"error":...,"ms":...}    test threw
 *   {"t":"done"}                                   all tests finished
 *
 * Unprefixed stdout is the candidate's own printing, which we capture and show back
 * to them rather than letting it corrupt the protocol.
 */

export const MARKER = '@@MOCKGCA@@';

export interface HarnessEvent {
  t: 'ready' | 'loaderror' | 'start' | 'result' | 'error' | 'done';
  id?: string;
  value?: unknown;
  error?: string;
  ms?: number;
}

export function pythonHarness(functionName: string): string {
  return `

# ============ mockGCA harness (appended automatically) ============
def __mockgca_main():
    import json, sys, time, traceback
    sys.setrecursionlimit(20000)

    def __mockgca_default(o):
        if isinstance(o, (set, frozenset)):
            try:
                return sorted(o)
            except TypeError:
                return sorted(o, key=repr)
        if isinstance(o, tuple):
            return list(o)
        if isinstance(o, bytes):
            return o.decode('utf-8', 'replace')
        if isinstance(o, complex):
            return [o.real, o.imag]
        if hasattr(o, 'tolist'):
            return o.tolist()
        if hasattr(o, '__dict__'):
            return {k: v for k, v in vars(o).items() if not k.startswith('_')}
        return str(o)

    def __mockgca_emit(obj):
        sys.stdout.write(${JSON.stringify(MARKER)} + json.dumps(obj, default=__mockgca_default) + "\\n")
        sys.stdout.flush()

    with open(sys.argv[1], 'r', encoding='utf-8') as __mockgca_f:
        __mockgca_tests = json.load(__mockgca_f)

    __mockgca_fn = globals().get(${JSON.stringify(functionName)})
    if not callable(__mockgca_fn):
        __mockgca_emit({
            "t": "loaderror",
            "error": "No function named '${functionName}' was found. Define it at the top level of your solution.",
        })
        return

    __mockgca_emit({"t": "ready"})
    for __mockgca_t in __mockgca_tests:
        __mockgca_emit({"t": "start", "id": __mockgca_t["id"]})
        __mockgca_started = time.perf_counter()
        try:
            __mockgca_value = __mockgca_fn(*__mockgca_t["input"])
            __mockgca_emit({
                "t": "result",
                "id": __mockgca_t["id"],
                "value": __mockgca_value,
                "ms": (time.perf_counter() - __mockgca_started) * 1000,
            })
        except BaseException:
            __mockgca_emit({
                "t": "error",
                "id": __mockgca_t["id"],
                "error": traceback.format_exc(limit=8),
                "ms": (time.perf_counter() - __mockgca_started) * 1000,
            })
    __mockgca_emit({"t": "done"})


if __name__ == "__main__":
    __mockgca_main()
`;
}

/** Shared by JavaScript and TypeScript; both run as CommonJS in the temp workspace. */
export function javascriptHarness(functionName: string): string {
  return `

// ============ mockGCA harness (appended automatically) ============
;(function __mockgca_main() {
  const __mockgca_fs = require('node:fs');
  const __mockgca_marker = ${JSON.stringify(MARKER)};

  function __mockgca_normalize(value, depth) {
    if (depth > 12) return '[max depth]';
    if (value === undefined) return null;
    if (typeof value === 'bigint') return Number(value);
    if (typeof value === 'number') return Number.isFinite(value) ? value : String(value);
    if (value instanceof Set) return [...value].map((v) => __mockgca_normalize(v, depth + 1));
    if (value instanceof Map) {
      return Object.fromEntries([...value].map(([k, v]) => [String(k), __mockgca_normalize(v, depth + 1)]));
    }
    if (Array.isArray(value)) return value.map((v) => __mockgca_normalize(v, depth + 1));
    if (value && typeof value === 'object') {
      const out = {};
      for (const k of Object.keys(value)) out[k] = __mockgca_normalize(value[k], depth + 1);
      return out;
    }
    return value;
  }

  function __mockgca_emit(obj) {
    process.stdout.write(__mockgca_marker + JSON.stringify(__mockgca_normalize(obj, 0)) + '\\n');
  }

  const __mockgca_tests = JSON.parse(__mockgca_fs.readFileSync(process.argv[2], 'utf8'));

  let __mockgca_fn;
  try {
    __mockgca_fn = ${functionName};
  } catch (err) {
    __mockgca_fn = undefined;
  }

  if (typeof __mockgca_fn !== 'function') {
    __mockgca_emit({
      t: 'loaderror',
      error: "No function named '${functionName}' was found. Define it at the top level of your solution.",
    });
    return;
  }

  __mockgca_emit({ t: 'ready' });
  for (const __mockgca_test of __mockgca_tests) {
    __mockgca_emit({ t: 'start', id: __mockgca_test.id });
    const __mockgca_started = process.hrtime.bigint();
    const __mockgca_elapsed = () => Number(process.hrtime.bigint() - __mockgca_started) / 1e6;
    try {
      const __mockgca_value = __mockgca_fn(...__mockgca_test.input);
      __mockgca_emit({ t: 'result', id: __mockgca_test.id, value: __mockgca_value, ms: __mockgca_elapsed() });
    } catch (err) {
      __mockgca_emit({
        t: 'error',
        id: __mockgca_test.id,
        error: (err && err.stack) || String(err),
        ms: __mockgca_elapsed(),
      });
    }
  }
  __mockgca_emit({ t: 'done' });
})();
`;
}
