
# Measurement

This is the chapter that separates a working system from a demo, and it is the
one almost everyone skips — because chapters 1–3 produce output that *looks*
finished. A table of citations, some overturned, some split, all plausible.

Plausible is not the same as correct, and you currently have no way to tell them
apart.

> **If this series has one job-relevant payoff, it is this chapter.** Nearly
> anyone can say "I fanned out to N agents and added a verifier." Very few can
> say "the single agent caught 4 of the 9 seeded defects, adding two blinded
> skeptics took it to 8 at 2.4× the tokens, and here is the curve." The second
> sentence is evidence of engineering. The first is a description of a diagram.

An **eval** is a test suite for a nondeterministic system. You do not assert; you
score. And scoring needs answers you already know.

---

## 1. Two sources of truth, and only one of them is free

![Where the labels come from. One set is free but approximate; one is exact but manufactured.](diagrams/ch4-ground-truth.png)

**The first source is the record itself.** Across the nine verdicts there are 100
finding rows — a reviewer made a claim about the code, and the judge ruled on it.
Those rulings are labels, produced as a side effect of normal work: 42
**Accepted**, 3 **Rejected**, and a handful of partials.

That is genuinely valuable and it is genuinely not the same task. A disposition
answers *"was the reviewer right about the code?"*; the auditor answers *"does
the cited test prove the claim?"* They overlap without coinciding, so this set
measures something adjacent to what you are building.

::: {.callout-warning}
**Warning:** Say that out loud in your write-up. A borrowed dataset that nearly
fits is the most common way an eval flatters a system — it produces a real
number measuring the wrong thing, and the number is what people remember.
:::

There is also a mundane obstacle worth knowing about before you budget the work.
The dispositions are not written in a controlled vocabulary. Across nine verdicts
they appear as `**Accepted**`, `**Rejected**`, `**Accepted in part**`,
`**partly**`, and `**partial**` — five spellings for three outcomes, because
they were written by different judges on different days. Normalising them is an
afternoon, and discovering that on the day you planned to report results is
worse than knowing now.

**The second source is manufactured, and it is the one to build the eval on.**

You know exactly what a defective citation looks like, because chapter 1 found
one. So make more. Take a citation the auditor rated `supported` and break it in
a way whose answer you know by construction:

```typescript
type Mutation = "strengthen" | "repoint" | "none";

// strengthen: add a clause the test demonstrably does not assert
//   "...and no sound recorded"
//   → "...and no sound recorded, and the score element is aria-live"
//
// repoint: keep the claim, cite a different test in the same file
//   tests/e2e/court.spec.ts:20  →  tests/e2e/court.spec.ts:71
//
// none: leave it exactly as it is (the control)
```

Every mutated item has a known correct verdict — `overstated`, `unsupported`, and
whatever the auditor said originally. Labels are now unlimited and free, and they
measure precisely the task you are running.

---

## 2. Leakage: the thing that will silently invalidate all of it

**Leakage** is when the answer is reachable from the input by some path other
than the one you intended to measure. It does not announce itself. It shows up
as a suspiciously good score.

Four leaks specific to this eval, all of which I would have shipped:

**The verdict text contains the disposition.** If you feed a subagent the
verdict row for a finding and ask it to adjudicate, the row often says
`**Accepted**` two columns over. You have asked it to read the answer.

**Mutations are detectable by style.** A clause you append to a claim reads
differently from the surrounding prose — different rhythm, different vocabulary,
no em-dashes. The model may be detecting *"this sentence was edited"* rather than
*"this clause is unproven"*, and those score identically while being completely
different capabilities. Mitigate by having the strengthened clauses drafted in
the register of the originals, and by including `none` controls so a
tell-detector shows up as false positives on unmutated items.

**The git history has the answer.** The auditor has a `bash` tool. `git log -p`
on a verdict file shows what was edited and when. If your mutation is a working-
tree edit, `git diff` prints it outright. Run the eval against a clean checkout
with the mutations applied as the committed state, or block `git` in the harness
for eval runs.

**The skeptic sees the auditor's answer.** Chapter 3 blinds it to the reasoning
but tells it the asserted verdict, which is deliberate. In the eval that becomes
a channel: if you only run skeptics on `supported` items and all your mutations
are on `supported` items, the skeptic learns that being asked at all means
something is wrong. Route a proportion of `none` controls through the skeptics
too.

---

## 3. What to measure

Fix the positive class first, and write it down, because everything else is
ambiguous until you do.

> **Positive** = the cited test does not prove the claim.

That is the `overstated` and `unsupported` verdicts together.

Then, on a run of *n* items with known answers:

|  | Really defective | Really fine |
|---|---|---|
| **Flagged** | true positive | false positive |
| **Passed** | false negative | true negative |

- **Precision** — of the citations it flagged, what fraction were really
  defective. Low precision wastes a reviewer's afternoon.
- **Recall** — of the really defective citations, what fraction did it flag. Low
  recall means the tool tells you the record is clean when it is not.

Chapter 3 already decided which of those is load-bearing here. A false clean bill
is the expensive error, so **recall is the number this system lives or dies on**,
and precision is a budget constraint. Report both, optimise the first.

Report the third thing too, which is not a rate:

- **Not audited.** Rate-limited, timed out, or crashed. Chapter 2 §5 argued this
  must never be folded into a denominator. An eval that quietly drops failures
  reports the precision of the subset that happened to work.

---

## 4. Baselines, or the number means nothing

A score with nothing to compare it against is decoration. Three baselines, in
increasing order of how much they should worry you:

**The mechanical check.** Does the path exist, is the line in range. This is the
one to run first, and on this record it passes 142 of 152 citations and finds
**zero** real defects — including the AC1 case, whose line number is perfectly
accurate. Recall: 0.00. That is the bar the whole project has to clear, and it
also explains why the project exists: the cheap check is not merely weaker, it is
actively reassuring while being blind.

**Grep for the claim's keywords in the test.** Slightly smarter, still hopeless.
The AC1 test contains the word `sounds`, so the claim about sound "matches."
Expect high recall and dismal precision — it flags nothing and passes everything,
or the reverse, depending on how you tune it. Either way it cannot see a helper.

**One agent, no skeptics** — chapter 1's program, run over everything. This is
the baseline that should make you nervous, because it is cheap and it is
probably decent. If two blinded skeptics at 2.4× the cost do not beat it by a
margin you can see, you have built an expensive way to get the same answer, and
the honest move is to ship the cheap one.

---

## 5. Ablations

An **ablation** is removing one component and re-scoring, which is the only way
to learn what any part of a pipeline is actually contributing.

The four worth running here:

| Configuration | Question it answers |
|---|---|
| Fan-out, one agent per citation, no skeptics | the chapter 2 baseline |
| One agent for all citations, no fan-out | does isolation matter, or just cost? |
| Fan-out + 1 skeptic | is one enough? |
| Fan-out + 2 skeptics | does the second earn its keep? |
| Skeptics at `effort: "medium"` | does the cheap skeptic hold? |

That last row is the one chapter 1 §3 promised. The auditor's job — read a test,
follow its helpers, decide what is actually asserted — is the hard half, and it
should stay at `high`. A skeptic checking one named clause is a narrower
question, and if `medium` scores the same you have cut the cost of the most
expensive stage in the pipeline by running it cheaper, not by running it less.
Chapter 3 chose to verify nearly everything precisely because a false clean bill
is costly; this is how you afford that choice.

Run it as an ablation rather than assuming either way. Effort trades thoroughness
against spend, and which side of the trade a task sits on is a property of the
task, not something you can reason out from the prompt.

The second row is the one to run even though it is annoying to set up. Chapter 2
argued from first principles that a long shared context degrades judgment. On a
corpus this size it also does not fit — so run it on a 40-citation subset where
it does fit, and find out whether isolation was buying quality or only buying
headroom. Both are legitimate reasons to fan out. They are not the same reason,
and you should know which one you have.

---

## 6. What good looks like

There is no universal threshold; there is a threshold implied by what happens
next. Here, output goes to a person who will re-read the flagged citations.

- **Recall below ~0.9 and the tool is misleading.** Its entire value proposition
  is "the record has been checked." A checker that misses one defect in four is
  worse than no checker, because it manufactures confidence.
- **Precision above ~0.6 is workable.** Two false alarms for every three real
  findings is a tolerable reading load when the alternative is reading all 152.
- **Not-audited must be zero, or loudly reported.** Non-negotiable, for the
  reason in chapter 2 §5.

And one standing risk, which is the last thing this chapter has to say.

::: {.callout-insight}
**Key Insight:** The eval measures the auditor against defects you know how to
manufacture. The defects that matter most are the ones you did not think of —
and the AC1 case is exactly that kind: not a wrong line number, not a missing
test, but a claim and an assertion that come apart on a distinction nobody
noticed. Your seeded mutations are modelled on the defect you have already
found. Score well and you have shown the system catches *that shape* of problem.
Keep sampling unmutated citations by hand anyway. The eval is a floor, not a
ceiling.
:::

*In the next chapter: getting this off your laptop — where it runs, what a
verdict landing in a pull request should trigger, and what breaks when nobody is
watching.*
