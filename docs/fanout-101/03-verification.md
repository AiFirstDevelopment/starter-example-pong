
# Verification

Chapter 2 ended on the unsolved problem: **the orchestrator cannot check the
work.** A subagent returns

```json
{ "verdict": "supported", "why": "The test asserts every clause of the claim." }
```

and the evidence behind it is gone. If it misread the helper — or never opened it
and wrote a plausible sentence from the test's name — you get a well-formed
object either way.

This chapter is about the fix, and about the one question that decides its shape.

---

## 1. Why "are you sure?" does nothing

The obvious move is to append one more turn:

```typescript
messages.push({ role: "user", content: "Are you sure? Double-check." });
```

This is close to worthless, for a mechanical reason rather than a mystical one.

Underneath, the model is a next-token predictor: it continues the text it is
given. Here the text it is given contains its own confident ruling, with several
thousand tokens of supporting reasoning attached. The most probable continuation
of *"the test asserts every clause of the claim"* plus *"are you sure?"* is
*"yes, confirmed."* You have not changed what it knows. You have added one more
reason for it to agree with itself.

You are not getting a second opinion. You are getting the same opinion, restated,
with the added downside that you now believe it twice.

**A real check requires a context that has not already committed to the answer.**
That means a new `messages` array — the same isolation mechanism from chapter 2,
used for a different purpose.

---

## 2. Blind the skeptic

Given a fresh context, the next decision is what to put in it. The tempting
answer — hand over the full transcript so the skeptic "has all the information" —
recreates the problem you just escaped:

- The reasoning is persuasive. It was written to be. A skeptic reading three
  thousand tokens of plausible argument tends to ratify it.
- The transcript is large, so you are back to paying for and degrading long
  contexts.

Send the **claim and the citation**, not the case for them:

```typescript
const task = {
  claim: "AC1 met: ... and no sound recorded (the game never constructs an " +
         "AudioContext before the start key).",
  ref: "tests/e2e/court.spec.ts:20",
  assertedVerdict: "supported",
};
```

The skeptic gets the same raw materials the auditor got, the same read-only
`bash` tool, and one extra thing: the conclusion it is being asked to attack. It
does its own reading, from the file, and reaches its own view.

::: {.callout-rule}
**Rule:** A verifier that reads the reasoning is grading an argument. A verifier
that reads the evidence is checking a fact. Only the second is worth paying for.
:::

---

## 3. Which direction to aim it

Here is the question that decides the design, and it is not "how do we check
everything." Checking everything twice doubles your bill for a uniform gain.
Verification should be aimed where being wrong is expensive.

So: which error hurts?

**A false `overstated`** — the auditor claims a citation is weaker than advertised
when it is in fact fine. Cost: a person opens the test, reads twenty lines,
disagrees, and moves on. Ten minutes, and the record is unharmed.

**A false `supported`** — the auditor waves through a citation that does not
prove its claim. Cost: the defect stays in the record, and the record is the
thing the entire quorum process exists to produce. Worse, it now carries a
machine's endorsement. The `single-player-pong` AC1 claim survived six review
lenses and a human judge; if an automated audit also blesses it, the next person
to wonder about it has three reasons not to look.

The asymmetry is stark, and it points the opposite way from most review
automation. A bug-hunting fan-out is drowning in false alarms, so it verifies its
*findings*. This one is a clean-bill-of-health machine, so it must verify its
*clean bills*.

```typescript
const needsSkeptic = results.filter(
  (r) => r.ok && r.verdict === "supported",
);
```

::: {.callout-warning}
**Warning:** This is the expensive direction, and there is no clever way around
it. Most citations come back `supported`, so verifying the supported ones means
verifying nearly everything — while verifying only the problems would have been
almost free. The cheap design is the wrong one. Say so out loud when you choose
it, because the temptation to quietly flip it will return every time you look at
the bill.
:::

---

## 4. The skeptic's prompt

The instruction has to do real work. "Verify this" produces agreement, because
agreeing is easy and the model has no reason to prefer the harder path.

```typescript
const SKEPTIC = `You are checking another auditor's work. It concluded that a
test PROVES a claim made in a code review record. Your job is to REFUTE that.

You are told the claim and the citation. You are NOT told the other auditor's
reasoning, on purpose.

Read the cited test yourself. Follow every helper it calls — claims are usually
lost inside helpers, not in the test body. Then look for any clause of the claim
that the test does not actually assert:

- a quantity the claim names and the test never checks
- a mechanism the claim asserts and the test only infers
- an assertion that would still pass if the claimed behaviour broke

If you find one, the conclusion was wrong. If after genuinely looking you cannot
find one, say so — do not invent a gap to seem useful.

Default to "refuted" when you are uncertain. A claim that cannot be shown to be
fully proven is not fully proven.`;
```

Two things in there are load-bearing.

**It is told to refute, not to check.** This is not a trick to bias the answer;
it is an instruction to spend its effort on the search that is worth doing. A
skeptic looking for the missing clause reads the helpers. A skeptic "verifying"
reads the test body and stops.

**Its tie-break runs toward the expensive direction.** Uncertainty resolves to
`refuted`, which sends the item to a human. That is the correct default when a
false clean bill is the costly error, and it is a decision you should make in the
prompt rather than leaving to chance.

---

## 5. Two skeptics, and what to do when they disagree

One skeptic is a coin with a bias. Run two, in parallel, in separate contexts:

```typescript
async function verify(item: Citation) {
  const votes = await Promise.all([
    skeptic(item), skeptic(item),
  ]);

  const refuted = votes.filter((v) => v.refuted).length;

  if (refuted === 0) return { ...item, confidence: "confirmed" };
  if (refuted === 2) return { ...item, confidence: "overturned" };
  return { ...item, confidence: "split" };      // <- a human reads this one
}
```

Resist collapsing `split` into a majority vote. It is the most informative
category you have: two independent readers of the same test disagreed about
whether it proves the claim, which usually means the *claim* is ambiguous rather
than that one reader was careless. On the AC1 case, a split would be telling you
that "no sound recorded" can be read two ways — which is exactly the defect.

A three-way outcome also gives the report an honest shape:

| Confidence | Meaning | Who acts |
|---|---|---|
| `confirmed` | auditor said supported, both skeptics failed to refute | nobody |
| `overturned` | both skeptics found a missing clause | fix the verdict |
| `split` | the skeptics disagreed | a person reads it |
| `problem` | the auditor already flagged it | a person reads it |

---

## 6. What it costs

Per citation: one audit, plus two skeptics on the supported ones. The skeptics
are cheaper than the audit — they are given the citation rather than having to
locate it — so call it 2.5× the single-pass cost overall.

For 117 citations that is a few dollars and about twenty minutes of wall-clock at
six-way concurrency. For the recurring case in chapter 5, where a run covers only
the verdicts that changed, it is cents.

That number is easy to defend. What is not yet defensible is whether any of it
works.

---

## 7. What this left broken

You now have a pipeline that fans out, checks itself, and reports four
confidence levels. Its output looks finished — a table of citations, some
overturned, some split, most confirmed.

And you have no idea whether it is right.

Everything so far has been argued from first principles: long contexts degrade,
committed contexts ratify, skeptics should be blinded and aimed at the expensive
error. Those arguments are sound, and not one of them is evidence. You cannot
currently answer the only questions that matter:

- Of the citations it flagged, how many are really defective?
- Of the defective citations in the record, how many did it find?
- Did the skeptics improve anything, or did they just cost 2.5×?

You cannot answer those by looking at the output, because the output is exactly
as plausible either way. That is the whole problem with this technology, stated
one last time.

*In the next chapter: where the labels come from — and this repository, like the
last one, has been labelling itself as a side effect of normal work.*
