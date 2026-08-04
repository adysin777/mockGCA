# How mockGCA scores you

**Short version:** each of the four questions is worth an equal quarter of the range,
you earn the fraction of its test cases your best submission passed, and the result is
mapped onto 200–600.

```
questionScore = testsPassed / testsTotal        (best submission only)
raw           = mean(questionScore for Q1..Q4)  (each question weighted equally)
score         = round(200 + 400 × raw)
```

A perfect run is 600. A blank paper is 200 — the floor is not zero, which surprises
people the first time.

## Why it works this way

The behaviours below are documented by CodeSignal, and mockGCA copies them:

| Behaviour | What mockGCA does |
| --- | --- |
| Highest-scoring submission per question is kept | You can experiment freely; only your best submit counts. Resubmitting never lowers your score. |
| Partial credit is real and reasonably generous | Every passing test earns credit, even if the solution times out on the large ones. |
| Test cases weighted equally within and across questions | Each question is worth exactly 25%, no matter whether it has 8 tests or 30. |
| Score reported on a 200–600 scale | Same range, same tier boundaries. |
| All four questions visible from the start, any order | Same. |

The equal-weighting rule is why a question with 30 tests can't quietly dominate one
with 8. Internally each question is normalized to its own pass rate first, then the
four are averaged.

## Tiers

| Score | Tier | Read as |
| --- | --- | --- |
| 525–600 | Elite | Roughly the top decile |
| 475–525 | Competitive | A strong signal |
| 425–475 | Solid | Passable for most mid-level bars |
| 350–425 | Borderline | |
| 200–350 | Below | Below the usual threshold |

These are the commonly reported bands for the post-2026 rescale, not an official
publication. Treat them as orientation, not as a company's actual cutoff — real bars
vary a lot by employer and role.

## Where this is an approximation

**CodeSignal has never published the exact formula**, so it would be dishonest to claim
parity. Two specific gaps:

1. **The real score is not linear in pass rate.** CodeSignal states plainly that a 400
   does not mean "40% correct". There's some undisclosed curve, and possibly a
   difficulty weighting across Q1–Q4. mockGCA uses a straight linear map because it's
   transparent and reproducible — you can always tell exactly why you got what you got.

2. **Speed is reported but not scored.** The real assessment factors in how quickly you
   work. mockGCA shows time-per-question in the report and leaves it out of the number,
   because inventing a speed coefficient would be making up precision that doesn't
   exist.

The practical consequence: **treat your mockGCA score as a relative signal, not a
prediction of your CodeSignal result.** Watching it move from 380 to 520 across a dozen
practice runs is the useful part. Reading a single 470 as "I would score 470" is not.

## Efficiency still matters

Even though speed isn't in the formula, algorithmic efficiency is — via `perf` tests.
Well-formed questions include at least one test large enough that a brute-force
solution exceeds the time limit while the intended solution doesn't. Blowing those
costs you real points, which is the same pressure the real assessment applies.

When a test times out, mockGCA kills the process and **restarts with the remaining
tests**, so one hanging case never costs you credit on the others.

## Tuning it

The weights live in `src/scoring/score.ts`, and `SCORE_MIN` / `SCORE_MAX` in
`src/shared/types.ts`. If you'd rather weight Q4 more heavily, or fold in a speed
bonus, that's the file to change — the report and the UI both derive from it.
