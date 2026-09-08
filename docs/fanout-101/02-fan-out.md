
# Fan-out

Chapter 1 built one agent that audits one citation. Now point it at the whole
record.

The naive move is to widen the prompt — *"audit these 117 citations"* — and let
one agent work through them. Don't. Understanding why is the point of this
chapter.

---

## 1. Why one big agent fails

From chapter 1 §5: context is everything sent on a turn, it grows with every
tool result, and all of it goes over the wire every time.

Auditing one citation costs about 10k tokens of tool results — the test body,
the helpers it calls, sometimes the source under test. Watch what happens when
they accumulate in one conversation:

| After citation | Context carried | What it feels like |
|---|---|---|
| 1 | ~12k | fine |
| 10 | ~110k | fine |
| 40 | ~410k | still no error |
| 100 | ~1M | at the ceiling |
| 117 | — | does not fit |

This one does not even reach the interesting failure before it hits a wall,
which makes it easy to dismiss as a size problem. It is not. Halve the corpus so
it fits and you still lose, for three reasons that compound:

**Quality decays.** By the fortieth citation the standing instruction — *a test
that asserts something weaker than the claim is overstated* — is a fraction of a
percent of the context, and thirty-nine of the model's own confident rulings are
sitting above it. It starts pattern-matching on those instead of on the evidence.
Five `supported` in a row makes the sixth more likely, and that has nothing to do
with the sixth test.

Nothing *fails* when this happens. There is no exception, no warning, no
degraded-mode flag. There is only a gradual slide in judgment that you can detect
in exactly one way, which is chapter 4.

**Cost explodes.** You resend the whole history every turn. One conversation over
all 117 costs on the order of 69 million input tokens; 117 independent
conversations cost about 1.4 million. The fan-out is not merely faster. It is
roughly fifty times cheaper.

**One failure kills everything.** A malformed tool result at citation 90 and you
have lost the previous 89.

---

## 2. A subagent is a fresh `messages` array

Here is the whole trick, and it is deflating:

```typescript
// citation A
const messagesA: MessageParam[] = [{ role: "user", content: promptFor(a) }];

// citation B — knows nothing about A. Not "forgot". Never had it.
const messagesB: MessageParam[] = [{ role: "user", content: promptFor(b) }];
```

That is it. A **subagent** is one clean context doing one piece of work. There is
no subagent API, no framework object, no registration. Chapter 1 §2 said the API
is stateless and the agent lives entirely in your loop; the direct consequence is
that a second agent is a second array.

What each one gets is worth stating positively, because it is the actual product
being bought:

- The system prompt is a large share of its context, not a rounding error.
- It has no earlier rulings of its own to be consistent with.
- Its failure is contained to one citation.
- Its 12k tokens are the 12k tokens that matter for *this* claim.

The hundredth citation gets the same quality of attention as the first. That property
is the entire reason for the chapter.

---

## 3. The orchestrator is plain code — and it finds its own work

The thing coordinating the subagents is not a model. It is a `for` loop with
concurrency control. No model decides which citation to audit next, because
nothing about that decision benefits from judgment.

And it should never be handed a list. **The orchestrator discovers the work on
every run**, which is the difference between a script that was true once and a
tool that stays true:

```typescript
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

/** One unit of work: a claim from a verdict, and the citation offered for it. */
export interface Citation {
  slug: string;        // "single-player-pong"
  criterion: string;   // "AC1"
  claim: string;       // the Evidence cell, verbatim
  ref: string;         // "tests/e2e/court.spec.ts:20"
}

const REF = /`?([A-Za-z0-9][A-Za-z0-9/._-]*\.ts):(\d+)`?/g;
const ROW = /^\|\s*(AC\d+|F\d+)\s*\|([^|]*)\|(.*)\|\s*$/;

export async function discover(repoRoot: string): Promise<Citation[]> {
  const workRoot = join(repoRoot, "docs", "work");
  const found: Citation[] = [];

  let slugs: string[];
  try {
    slugs = (await readdir(workRoot, { withFileTypes: true }))
      .filter((e) => e.isDirectory()).map((e) => e.name).sort();
  } catch {
    return found;                       // no docs/work at all — not an error
  }

  for (const slug of slugs) {
    let text: string;
    try {
      text = await readFile(join(workRoot, slug, "verdict.md"), "utf8");
    } catch {
      continue;                         // planned or built, not yet adjudicated
    }

    for (const line of text.split("\n")) {
      const row = ROW.exec(line);
      if (!row) continue;

      const [, criterion, , evidence] = row;
      const claim = evidence.trim();
      const seen = new Set<string>();

      for (const [, file, lineNo] of claim.matchAll(REF)) {
        const ref = `${file}:${lineNo}`;
        if (seen.has(ref)) continue;
        seen.add(ref);
        found.push({ slug, criterion, claim, ref });
      }
    }
  }

  return found;
}
```

That is the code, not a sketch of it —
[`tools/audit-evidence/discover.ts`](../../tools/audit-evidence/discover.ts) is
this file with its comments. Both `catch` blocks are load-bearing rather than
defensive noise: a repository with no `docs/work` yet has nothing to audit, and a
work item that has been planned but not adjudicated has no verdict. Neither is an
error, and treating either as one would make the tool useless on the day it was
most worth running.

Today that returns 117 citations across nine verdicts. Tomorrow, when
`two-buttons-and-hibernation` finishes adjudicating and its verdict lands, it
returns however many that verdict adds — with no edit to this file, no list to
update, and no chance of the list silently going stale. The same is true when a
verdict is amended, when a slug is renamed, or when a tenth lens starts citing
evidence.

::: {.callout-rule}
**Rule:** Never hardcode the work list. An orchestrator that is told what to
audit is only correct on the day it was written; one that looks is correct
whenever it runs. This is what makes the difference between a demo and something
you can put in CI — which is exactly where chapter 5 puts it.
:::

The count is therefore not a constant of the system. Every figure in this book —
117, nine verdicts, 67 criteria — is a reading taken on one day, and the
program is designed so that none of them are load-bearing.

One of those numbers moved while this was being written, and it is worth saying
why rather than quietly renumbering. A first pass counted every `file.ts:LINE`
appearing anywhere in a verdict and got 152. The parser above counts only those
inside a table row keyed by an `AC` or an `F`, and gets 117. The difference is
thirty-five references that live in prose — narrative sections, notes on what was
changed — with no claim attached to them. Those are not units of work: there is
nothing to audit a citation *against* unless a claim sits beside it. The number
fell because the definition got precise, which is what implementing a thing does
to it.

---

## 4. Fanning out

```typescript
export async function auditAll(repoRoot: string, concurrency = 6) {
  const work = await discover(repoRoot);
  console.log(`discovered ${work.length} citations in ${
    new Set(work.map((c) => c.slug)).size} verdicts`);

  const results: AuditResult[] = [];
  let cursor = 0;

  async function worker() {
    while (cursor < work.length) {
      const item = work[cursor++];
      try {
        const audit = await auditCitation(item.claim, item.ref, repoRoot);
        results.push({ ...item, ...audit, ok: true });
      } catch (err) {
        results.push({ ...item, ok: false, error: String(err) });
      }
    }
  }

  await Promise.all(
    Array.from({ length: concurrency }, () => worker()),
  );

  return results;
}
```

Small as it is, three decisions in there are the ones that matter.

**Concurrency is bounded.** `Promise.all` over 117 unbounded requests earns you
`429 Too Many Requests`, and enough of them to fail the run. Six at a time is a
starting point; chapter 5 is about picking the number honestly.

**Failures are recorded, not thrown.** One citation that times out must not take
down the other 116. The `catch` is not defensive clutter — it is what makes the
next point possible.

**Failures are counted, and they are not successes.** This is the one people get
wrong.

---

## 5. Honest failure counts

The tempting shape is:

```typescript
} catch {
  return null;                     // then .filter(Boolean) later
}
```

Do not. A `null` that gets filtered out is a citation you never audited being
silently reported as a clean record. Run this over a corpus where forty calls
were rate-limited away and you will print *"148 supported, 4 overstated"* and
believe the record is in good shape.

The output has to distinguish three things:

```typescript
const supported   = results.filter((r) => r.ok && r.verdict === "supported");
const problems    = results.filter((r) => r.ok && r.verdict !== "supported");
const notAudited  = results.filter((r) => !r.ok);

console.log(`${supported.length} supported, ${problems.length} problems, ` +
            `${notAudited.length} NOT AUDITED`);

if (notAudited.length) process.exitCode = 1;
```

::: {.callout-warning}
**Warning:** Silent partial success is the characteristic failure of every
fan-out, and it is worse here than in most places, because the output of this
tool is *reassurance*. A tool whose job is to tell you the record is trustworthy
must never be able to say so by accident.
:::

---

## 6. The narrow return

Each subagent burns 8–15k tokens reading tests and helpers. What comes back to
the orchestrator is about forty:

```json
{
  "slug": "single-player-pong",
  "criterion": "AC1",
  "ref": "tests/e2e/court.spec.ts:20",
  "verdict": "overstated",
  "why": "The test asserts no sound was played, not that no AudioContext was constructed.",
  "provenByTest": "No sound is played before the start key."
}
```

That ratio is the point, not a side effect. It is what keeps the orchestrator's
own context tiny no matter how many verdicts exist — 117 of these is about 5k
tokens, and a thousand would still be manageable. The system scales with the
record because the summaries scale and the transcripts do not.

It is also, immediately, the problem.

---

## 7. What this left broken

Read that object again. It is well-formed, it is specific, it names a file and a
mechanism, and it is completely unverifiable from where the orchestrator sits.

The 12k tokens of evidence that produced it are gone — discarded with the
subagent's context, which is precisely what you wanted for cost and quality. What
survives is a confident sentence.

If the subagent misread the helper, or never opened it and inferred a plausible
story from the test name, **you get the same object**. The narrow return that
makes fan-out affordable is the same thing that makes it unauditable. You cannot
solve this by returning more, because returning the transcript rebuilds the
context problem you just paid to escape.

You need something that did not write the answer to check the answer.

*In the next chapter: a second opinion that is actually second, why "are you
sure?" is worthless, and which direction to aim the skeptics — which for this
job is the opposite of the obvious one.*
