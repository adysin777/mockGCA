# mockGCA

A local, offline-friendly simulator for the **General Coding Assessment** — the
CodeSignal-style timed pre-screen used by Anthropic and others. Four questions, 70
minutes, scored 200–600.

The point isn't just to have a practice test. It's to have one that **never runs out**:
an AI researches and writes new questions, complete with test cases and a reference
solution, and mockGCA verifies each one by actually running that solution against those
tests on your machine before it's ever served to you.

Everything runs locally. Your code never leaves your computer.

```
┌────────────────────────────────────────────────────────────────┐
│ Q1 warmup 100%  Q2 easy —  Q3 medium —  Q4 hard —      1:04:22 │
├──────────────────────────────┬─────────────────────────────────┤
│ Peak Load Per Window         │  def peak_loads(loads, k):      │
│                              │      window = deque()           │
│ A capacity planner samples…  │      …                          │
│                              ├─────────────────────────────────┤
│ Constraints                  │  Tests    8/10 passed (80%)     │
│ 0 <= loads.length <= 10^5    │  ● Test 9  Timed out    perf    │
└──────────────────────────────┴─────────────────────────────────┘
```

## Install

You need **Node 20.11+**. That's it — no Docker, no database, no native compilation.

```bash
npx mockgca
```

Or from a clone:

```bash
git clone https://github.com/<you>/mockGCA.git
cd mockGCA
npm install     # also builds the app
npm start
```

Either way your browser opens on `http://127.0.0.1:7878` with a bank of eight
ready-to-play questions. Windows, macOS and Linux are all supported and tested in CI.

To solve problems in a given language you need that language's runtime installed —
mockGCA only offers languages it can actually find:

| Language | Requirement |
| --- | --- |
| Python 3 | `python3` (or `python` / `py`) on your PATH — **recommended** |
| JavaScript | nothing extra; uses the Node running mockGCA |
| TypeScript | Node 22.6+ (native type stripping) |

## How it works

**Taking an assessment.** Four questions are drawn from the bank, one per difficulty
slot, seeded randomly. All four are visible from the start and answerable in any order.
*Run* executes the two or three visible tests; *Submit* runs all of them — including the
hidden ones, whose inputs and expected values are never sent to the browser until the
assessment ends. Your highest-scoring submission per question is what counts, so
experimenting is free.

**Scoring.** Each question is worth an equal quarter of the range, you earn the fraction
of its test cases your best submission passed, and that maps onto 200–600. Partial
credit is real: a brute-force solution that only fails the performance test still keeps
every point it earned. Full details, and an honest account of where this approximates
the real thing, are in [docs/SCORING.md](docs/SCORING.md).

**Efficiency still costs you.** Well-formed questions carry at least one `perf` test
sized so a naive solution times out while the intended one doesn't. When a test times
out, mockGCA kills the process and **restarts with the remaining tests**, so one hanging
case never costs you credit on the others.

## Filling the question bank

Open **Question bank → ✨ Find new questions**. Pick how many, which slots, and
optionally which topics to emphasize. Each question goes through four stages, streamed
live:

1. **Draft** — the model writes the statement, tests, and reference solutions against a
   strict JSON schema.
2. **Fill** — expected outputs for large performance tests are computed by running the
   reference solution. This only happens *after* the hand-computed tests have proven
   that solution correct; a solution that already fails one of them is never allowed to
   define anything.
3. **Verify** — every reference solution is executed against every test. If anything
   fails, the failures are fed back for one repair attempt.
4. **File** — the question is checked for overlap with what's already in the bank and
   saved.

**Only questions whose reference solution passes every one of their own tests are marked
`validated`, and only validated questions are ever served.** Anything else is kept as a
`draft` with the failure reasons attached, so you can inspect or fix it rather than
losing the work.

### Providers — bring your own tokens

| Provider | How to enable | Notes |
| --- | --- | --- |
| **Claude Code CLI** *(default)* | [Install it](https://claude.com/claude-code) and sign in | Uses your existing Claude subscription. Runs a real agent loop, so it can web-search current GCA-style questions to calibrate against. |
| **Anthropic API** | `export ANTHROPIC_API_KEY=sk-ant-…` | Uses structured outputs, so the response is schema-guaranteed. Billed per token. |

mockGCA auto-detects whichever is available and prefers the CLI, since it costs nothing
extra if you already have a subscription. Force one with `--provider`, and pick a model
with `--model` (default `claude-sonnet-5`). No key is ever written to disk.

## Tags and indexing

Every question carries structured tags, so a bank of hundreds stays navigable and you
can always tell where a question came from:

```jsonc
{
  "id": "q3-peak-load-per-window-e9efa9",   // slot + slug + content hash
  "slot": 3, "difficulty": "medium",
  "tags": {
    "topics": ["arrays", "sliding-window"],       // controlled vocabulary
    "patterns": ["monotonic-deque", "sliding-window-fixed"],
    "dataStructures": ["deque", "array"],
    "complexityTarget": "O(n)",
    "skills": ["optimization", "off-by-one"],
    "custom": []
  },
  "status": "validated",                     // draft | validated | retired
  "provenance": {
    "source": "handwritten",                 // or "ai-generated" / "imported"
    "provider": "claude-code", "model": "claude-sonnet-5",
    "promptVersion": "gen-v1", "webSearchUsed": true,
    "noveltyCheck": { "nearestId": "…", "similarity": 0.12 }
  },
  "stats": { "timesServed": 7, "avgPassRate": 0.62 }
}
```

The bank browser filters on any of these. `promptVersion` means a prompt revision that
turns out to produce weak questions can be found and retired later; `stats` feeds the
selector, which prefers questions you've seen least.

One question per file under `questions/slot-<n>/<id>.json`, with a regenerated
`index.json`. They're plain JSON, deliberately: diffable, reviewable, and shareable as
question packs over a pull request.

## Command line

```
mockgca [options]

  -p, --port <number>       Port to listen on (default 7878, 0 picks a free one)
      --host <address>      Interface to bind (default 127.0.0.1)
      --bank <dir>          Question bank directory
      --data <dir>          Where exam sessions live (default ~/.mockgca)
      --seed <string>       Fix the exam seed so the same paper is drawn every time
      --duration <minutes>  Exam length (default 70)
      --language <id>       Default language: python | javascript | typescript
      --provider <id>       AI provider: claude-code | anthropic-api (default: auto)
      --model <name>        Model for question generation
      --no-open             Don't open a browser
```

By default the bank lives in `~/.mockgca/questions`, seeded from the packaged questions
on first run. Working in a clone and want new questions committed to the repo instead?
Run `npm start -- --bank ./questions`.

**Sharing an exact paper:** every assessment shows its seed. `mockgca --seed abc123`, or
typing the seed on the home screen, draws precisely the same four questions.

## Running code safely

**Submitted and generated code runs as a normal process with your user's privileges.**
There is no syscall sandbox. Each run gets a scratch directory, a per-test timeout, and
a killed process tree when it overruns — but that is resource control, not isolation.

In practice:

- **Your own solutions** are code you just wrote. No new risk.
- **AI-generated reference solutions** are the real consideration, because verification
  executes them. mockGCA shows you that code — Question bank → *solution* tab — before
  you press *Re-verify*, and generated questions land as drafts you can read first.
- **Question packs from other people** are third-party code. Read the reference
  solutions before validating them, exactly as you would any script off the internet.

If that trade-off doesn't suit you, run mockGCA inside a container or VM.

The server binds to `127.0.0.1` and has no authentication, which is fine for a local
tool and *not* fine on a shared machine. Don't pass `--host 0.0.0.0` unless you
understand that anyone who can reach the port can run code as you.

## Development

```bash
npm run dev        # API with reload on :7878
npm run dev:web    # Vite UI with HMR on :5173, proxying to the API
npm test           # 104 tests
npm run typecheck
npm run seed:build # rebuild questions/ from scripts/seed, re-verifying every solution
node scripts/smoke.mjs   # drive a whole assessment against the built server
```

Layout:

```
src/
  bank/     schema, storage, seeded selection, verification
  exec/     language adapters, test harnesses, the runner
  ai/       provider abstraction, prompts, generation pipeline
  scoring/  the 200-600 model
  server/   HTTP API and CLI
  web/      React + Monaco UI
questions/  the shipped question bank
```

Adding a seed question means editing `scripts/seed/questions.ts` and running
`npm run seed:build`, which verifies every reference solution against every test and
refuses to write anything that fails. CI checks the rebuild is byte-identical, so a
question can't drift out of sync with the code that produced it.

## Caveats worth knowing

- **The score is an approximation.** CodeSignal has never published its formula, and it
  is explicitly not linear in test cases passed. Treat mockGCA's number as a relative
  signal — watching it climb across attempts is the useful part; reading a single 470 as
  "I would score 470" is not.
- **Speed is measured but not scored.** The real assessment factors in how fast you
  work. mockGCA reports time per question and leaves it out of the number rather than
  inventing a coefficient.
- **Generated questions vary in quality.** Verification guarantees the reference
  solution passes the tests. It cannot guarantee the statement is unambiguous or the
  problem is interesting. Skim new questions in the bank browser; retire the duds.

## License

MIT
