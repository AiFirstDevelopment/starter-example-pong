
# Where It Runs

Chapters 1–4 built the thing and proved it works. This one is about running it
somewhere other than your laptop, and what breaks when nobody is watching.

---

## 1. Know the shape of the workload

Almost every infrastructure decision here follows from one observation:

**An orchestrator spends its life blocked on network calls.**

- Near-zero CPU. It is not computing anything; it is waiting on HTTP.
- Long wall-clock. 117 citations at six-way concurrency is 15–30 minutes.
- It holds state the whole time — the results collected so far.
- It is bursty. Nothing for days, then a run the moment a verdict lands.

That combination rules some options in and out immediately.

![Choosing where the orchestrator runs. The question is not scale, it is what happens when it dies at 80%.](diagrams/ch5-where-it-runs.png)

For this auditor both live paths are easy: **a plain CLI while you build it**,
**GitHub Actions once it is real**. Its input is a git repository and its trigger
is "a verdict changed" — Actions gives you both for free, and it is just a
container running your CLI.

Don't reach for a durable workflow engine until you have felt the pain that makes
it necessary. Resumability is a real feature with a real cost, and a 20-minute
job you can simply rerun does not need it.

---

## 2. Why Lambda is awkward for this one

Serverless is the reflex for "bursty, event-driven, no servers to run," and it is
the wrong reflex here for two reasons.

**The 15-minute ceiling.** A full sweep exceeds it. You can decompose — one
invocation per citation, fanned out by a queue — and now you own a distributed
system with partial-failure semantics, a results store, and a completion signal,
to run a job that a `for` loop handled.

**It has no repository.** The auditor's entire job is reading files in a
checkout. On Actions the repo is already there. On Lambda you are shipping a
checkout step into a function that is not supposed to have a filesystem.

Lambda is right when the unit of work is small, stateless and independent. Ours
is small and independent, but the *orchestrator* is neither.

### And why not the Batch API

The other reflex, once you see the bill, is the Batch API — submit many requests
at once, collect them when they finish, pay half. A weekly sweep that nobody is
waiting on looks like exactly that workload.

It does not fit, and the reason is worth internalising because it applies to
every agent you will build. A batch entry is **one request and one response**.
Our unit of work is neither: it is a loop that reads a test, decides it needs a
helper, reads that, and only then answers. Each of those turns depends on the
previous one's tool result, which does not exist until your code produces it.
There is no way to submit that as a single request, because the second turn has
not been written yet.

Batching applies to the parts of a pipeline that *are* single-shot. If the
auditor ever grows a cheap classification pass — say, a first sweep that sorts
citations by how likely they are to repay a full audit — that pass batches
perfectly and halves its own cost. The agentic part does not.

---

## 3. The trigger, and why discovery pays off here

Chapter 2 §3 insisted the orchestrator discover its own work instead of being
handed a list. This is where that decision returns the investment.

The repository already runs [`regression-tests.yml`](../../.github/workflows/regression-tests.yml)
on every pull request into `main`. The auditor is a second workflow with a path
filter:

```yaml
name: Evidence audit

on:
  pull_request:
    branches: [main]
    paths:
      - 'docs/work/**/verdict.md'
      - 'tests/**'
      - 'worker/tests/**'

jobs:
  audit:
    runs-on: ubuntu-latest
    timeout-minutes: 30
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version-file: .nvmrc, cache: npm }
      - run: npm ci
      - run: npx tsx tools/audit-evidence/cli.ts --changed-since origin/main
        env:
          ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}
```

Two path globs, and the second is the one people forget. A verdict's citations
can rot without the verdict being touched at all — someone edits a test, the
claim it proved quietly stops being proved, and no diff to `docs/work/` ever
happens. Watching the tests as well as the verdicts is what makes this a guard
rather than a one-time cleanup.

Because `discover()` globs rather than reads a list, none of this needs
maintaining. A tenth work item lands, its verdict matches the glob, its citations
are audited on the next run. Nobody updates anything.

**Incremental by default, full sweep on a schedule:**

```typescript
const all = await discover(repoRoot);
const work = opts.changedSince
  ? all.filter((c) => touchedFiles.has(`docs/work/${c.slug}/verdict.md`)
                   || touchedFiles.has(c.ref.split(":")[0]))
  : all;
```

A PR that adds one verdict audits perhaps sixteen citations — a couple of minutes
and a few cents. A weekly `schedule:` run does all 117 and catches the drift that
per-PR runs cannot see, because drift is exactly what happens between PRs.

---

## 4. Rate limits are a certainty, not an edge case

Your account has a ceiling on requests and tokens per minute. Six-way concurrency
over a long run will meet it, and the API will tell you so with `429`. You will
also meet `529` — the service is overloaded, which is not your fault and is
equally fatal if unhandled.

Both are retryable. Neither should be retried immediately or in lockstep:

```typescript
async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as { status?: number }).status;
      const retryable = status === 429 || status === 529 || status === 500;
      if (!retryable || i >= attempts - 1) throw err;

      const backoff = 2 ** i * 1000;
      const jitter = Math.random() * 1000;      // <- do not skip this
      await new Promise((r) => setTimeout(r, backoff + jitter));
    }
  }
}
```

The jitter is not decoration. Without it, six workers that hit a limit together
retry together, forever, in a synchronised wave.

The official SDK already does some of this. By default it retries **twice**, on
408, 409, 429 and 5xx plus connection errors, with its own backoff — so the
snippet above is a second layer, and two layers of exponential backoff produce a
run that takes an hour for no visible reason. Decide which one owns the policy
and turn the other down (`maxRetries: 0` if you want yours to be the only one).

While you are there, know the request timeout: it defaults to 10 minutes, and in
the TypeScript SDK it is expressed in **milliseconds** while the Python and Ruby
SDKs take seconds. A `timeout: 30` meant as half a minute is 30 milliseconds, and
every call fails instantly.

---

## 5. Two cost controls that pay for themselves

**Cache the prefix.** Every one of the 117 subagents sends an identical system
prompt and identical tool definitions — around 800 tokens of unchanging text at
the front of each request. **Prompt caching** lets the API reuse that prefix
instead of reprocessing it:

```typescript
system: [{
  type: "text",
  text: SYSTEM,
  cache_control: { type: "ephemeral" },
}],
```

The cache is keyed on an exact prefix match, so the rule is structural: put
everything constant at the front and everything per-citation at the back. Get
that ordering wrong — interpolate the citation into the system prompt, say — and
the hit rate is zero, silently. It still works. It just costs full price.

**Cap the spend, in the harness.** Not in a dashboard alert that arrives
afterwards:

```typescript
let spent = 0;
const CEILING = 5_000_000;      // input tokens for one run

// after each response
spent += res.usage.input_tokens + res.usage.output_tokens;
if (spent > CEILING) throw new Error(`spend ceiling hit at ${spent} tokens`);
```

A bug that makes an agent loop — asking for the same file forever until the turn
limit — costs the same whether you notice in ten minutes or on the invoice. The
ceiling is the difference.

Pick the number rather than guessing it. The API will count tokens for a request
without running it, which turns the ceiling from superstition into arithmetic:

```typescript
const { input_tokens } = await client.messages.countTokens({
  model: "claude-opus-5",
  system: SYSTEM,
  tools: [BASH_TOOL, REPORT_TOOL],
  messages: [{ role: "user", content: promptFor(work[0]) }],
});
// one citation's opening turn × the discovered work × a turn-growth factor
```

Do not reach for a third-party tokenizer to do this. Token counts are
model-specific and the count that matters is the one the API will bill you for.

---

## 6. What breaks when nobody is watching

**The tool must actually be read-only.** Chapter 1 §7 filtered shell
metacharacters, and on a laptop that felt like ceremony. In CI, with a checkout
and a token in the environment, it is the boundary. The agent is reading files
whose content it did not write; keep the harness the thing that decides what runs.

**The report must fail loudly.** Chapter 2 §5 argued that not-audited is not a
success. In CI that means a non-zero exit when anything went unaudited, and a
summary that leads with the number:

```
117 discovered · 104 confirmed · 4 overturned · 5 split · 4 problems · 0 NOT AUDITED
```

**Do not make it a merge gate yet.** The regression suite is a required check
because it is deterministic. This is not — chapter 4's whole premise is that its
output is scored, not asserted. A nondeterministic required check trains people
to re-run until green, which destroys the signal and the trust at once. Post a
comment. Let it earn a gate later, on the evidence chapter 4 produces, and gate
only the unambiguous class (`overturned`) if you ever do.

**Pin the model.** `claude-opus-5`, not a floating alias. Chapter 4's numbers
describe one model; a silent change underneath means your recall figure now
describes something you never measured.

---

## 7. Where this leaves you

Five chapters, and the pipeline they describe is small: a loop with two tools, a
discovery glob, a bounded fan-out, two blinded skeptics, an eval built on seeded
defects, and a workflow file.

The failure modes were the real subject. Context degradation, confident wrong
answers, silent partial success, a metric that measures the wrong thing — none of
those are artifacts of hand-rolling this. They are properties of the technique,
and every framework you might reach for instead inherits all four. Having built
it once at this size, you can now recognise them in something larger.

And there is a finding to go fix. `single-player-pong`, AC1: the record claims
the game never constructs an `AudioContext` before the start key, and the suite
proves only that it plays no sound. One hundred and sixteen to go.
