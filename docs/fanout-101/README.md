# Fan-out 101

A ground-up walkthrough of agents and multi-agent orchestration, built around one
real job in this repo: **the evidence auditor**.

Every change here goes through the quorum pipeline and ends in a
`docs/work/<slug>/verdict.md` — a judge's ruling that names each acceptance
criterion, declares it met, and cites a test as proof. Nothing checks whether
those citations are true, and the repository's whole quality argument rests on
them.

As of this writing there are **nine verdicts** carrying **117 citations** — 98
from 67 acceptance criteria, 19 from finding rows — pointing at 37 different
source files. A mechanical check — does the path exist, is the line in range —
passes 113 of the 117 and finds nothing. The
worked example throughout is the very first citation of the set:
**`single-player-pong` AC1**, cited to `tests/e2e/court.spec.ts:20`, whose claim
turns out to be **overstated** — the record says the game never constructs an
`AudioContext` before the start key; the test proves only that it plays no sound.

None of those figures are hardcoded anywhere in the design. Chapter 2 builds the
orchestrator so it **discovers its work on every run**: a new verdict is audited
the next time it runs, with no edit to anything.

| Chapter | Covers |
|---|---|
| [1 — The Agent Loop](01-the-agent-loop.md) | What an agent is, the Messages API wire format, the anatomy of a tool, context, and a working single-citation auditor |
| [2 — Fan-out](02-fan-out.md) | Discovering the work; one clean context per citation; concurrency, honest failure counts, and the narrow return that makes it work |
| [3 — Verification](03-verification.md) | Blinded adversarial skeptics, aimed at the direction that is expensive when wrong — which here is the clean bills, not the findings |
| [4 — Measurement](04-measurement.md) | Ground truth from the judge's own dispositions and from seeded defects, leakage, precision/recall, baselines and ablations |
| [5 — Where It Runs](05-where-it-runs.md) | CLI vs Actions vs Lambda, path-filtered triggers, rate limits, prompt caching, spend caps, and what breaks unattended |

Examples are TypeScript against `@anthropic-ai/sdk`, and they are not
illustrations: the working tool is in
[`tools/audit-evidence/`](../../tools/audit-evidence/), type-checked by
`npm run build` and covered by the `tools` project in `npm run test:unit`. It
audits the review record and has nothing to do with the game — no part of how
Pong itself is built, bundled or behaves is affected.

Two modes need no API key, which is the fastest way to see what this is about:

```bash
npx tsx tools/audit-evidence/cli.ts --dry-run      # what would be audited
npx tsx tools/audit-evidence/cli.ts --mechanical   # the baseline it must beat
```

## Who this is for

You write software. You have not built anything on top of a language model
before, and you would like to stop nodding along when people say "multi-agent."

Assumed: HTTP, JSON, async/await, a shell, CI. Not assumed: anything about
machine learning, or any AI vocabulary at all — each term is defined where it
first appears. There is no maths in here, and nothing about training models.
Everything is ordinary application code calling an ordinary HTTP endpoint.

| Term | First defined | In one line |
|---|---|---|
| model / LLM | ch1 §1 | A hosted function: text in, text out. No memory, no filesystem, nondeterministic. |
| prompt | ch1 §1 | The text you send it. |
| hallucination | ch1 §1 | A confident, well-formed, fabricated answer. The normal failure mode, not an edge case. |
| tool | ch1 §1, §7 | A JSON schema you advertise; the model *asks* to use it, **your** code runs it. |
| JSON Schema | ch1 §7 | The ordinary standard for describing a JSON shape. Tool inputs are always `type: "object"`. |
| strict mode | ch1 §7 | `strict: true` turns the schema from guidance into a guarantee. |
| thinking / effort | ch1 §3 | Reason before answering; and the dial for how hard to try. |
| parallel tool use | ch1 §8 | Several tool calls in one turn — answer them all, in one message. |
| harness | ch1 §1 | The loop around the model. Ordinary code. Harness + model = agent. |
| token | ch1 §5 | The billing and size unit for text. ~¾ of a word. |
| context / context window | ch1 §5 | Everything sent on one turn; and the hard ceiling on it. |
| subagent | ch2 §2 | A fresh `messages` array. That is genuinely all. |
| orchestrator | ch2 §3 | The plain code that fans work out to subagents. Not a model. |
| eval | ch4 | A test suite for a nondeterministic system: scored, not asserted. |
| leakage | ch4 §2 | The answer reachable by a path you did not intend to measure. |
| precision / recall | ch4 §3 | Of what it flagged, how much was real; of what was real, how much it flagged. |
| ablation | ch4 §5 | Remove one component, re-score, learn what it was contributing. |

## The through-line

Each chapter exists because the previous one left something broken:

1. One agent works and finds a real defect, but **stopping is not the same as
   succeeding** — a fabricated answer would have looked identical.
2. A hundred and fifty-two agents fix the context problem, but only a summary
   comes back — so **the orchestrator cannot check the work**.
3. Blinded skeptics check it, but **you still cannot tell if any of it is
   working**.
4. Measurement tells you, and then you have to **run it somewhere**.

The failure modes in chapters 2–4 — context degradation, confident wrong answers,
silent partial success — are not artifacts of hand-rolling. They are properties
of the technique, and frameworks inherit every one of them.

## Building the PDF

The chapters double as the source for a print-ready book. Requires `pandoc`,
XeLaTeX and `mmdc` (see [`build.sh`](build.sh)):

```bash
docs/fanout-101/build.sh
```

Output is `docs/fanout-101/book.pdf`. Diagrams are pre-rendered from the
committed `.mmd` sources under `diagrams/` — XeLaTeX cannot render mermaid, so
the `.png` is the build artifact and the `.mmd` is the editable source.
