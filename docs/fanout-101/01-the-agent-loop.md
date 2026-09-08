
# The Agent Loop

> **Where this is going.** The series builds an **evidence auditor** for this
> repository. Every change here goes through a quorum pipeline that ends in a
> `docs/work/<slug>/verdict.md` — a judge's ruling that names each acceptance
> criterion, declares it met, and cites a test as proof: *"AC1 | yes |
> `tests/e2e/court.spec.ts:20` — …"*. Nine verdicts exist as of this writing,
> carrying **152 such citations** between them.
>
> Nothing checks whether those citations are true. The whole quality argument of
> this repository rests on them, and they have never been audited. That is the
> job we are automating.
>
> The worked example is the very first one: **`single-player-pong`, AC1**, cited
> to `tests/e2e/court.spec.ts:20`. It is a real defect, and we will take it end
> to end.
>
> This chapter builds **one agent that audits one citation**. Multiple agents
> come later, and they will not make sense until this part does.
>
> **Assumed background:** you write software; you have never built against a
> language model. Every AI-specific idea is defined where it first appears.

---

## 1. First the model, then the agent

If you have never built against one, the mental model you need is small.

A **large language model** (LLM) is a hosted function. You POST some text, it
returns some text. That is the entire interface. It has no memory between calls,
no filesystem, no network, and no ability to run anything. The word **prompt**
just means the text you send it.

Three properties of that function will feel wrong to you as a programmer, and
all three drive every decision in this series:

- **It is not deterministic.** Identical input can produce different output on
  two consecutive calls. There is no seed you can pin to make that go away, so
  you cannot write `assertEqual` against it and you cannot reproduce a bug by
  re-running it. On current models there is not even a dial to turn down:
  `temperature`, `top_p` and `top_k` were removed, and sending one returns a
  400. Nondeterminism here is not a setting you forgot — it is the interface.
- **It fails by being plausible.** Buggy code throws, or returns something
  visibly wrong. A model returns a confident, well-formatted, completely
  fabricated answer that is indistinguishable from a correct one. (The jargon
  for this is a **hallucination**; it is not a rare edge case, it is the normal
  failure mode.)
- **Every call costs money**, priced by the volume of text in and out.

So: you cannot assert equality, you cannot trust one result, and you cannot
ignore your call count. Chapter 3 exists because of the second property and
chapter 4 because of the first.

Now — a plain model call is one shot: text in, text out. It cannot read a file,
run a command, or check whether it was right. And our job is *entirely* about
reading files. The claim lives in a verdict; the evidence lives in a test; the
truth of the claim lives in the gap between them.

An **agent** is that same call wrapped in a loop, with tools:

1. You give it a goal.
2. The model decides on an action — say, run `sed -n '20,44p'` on a spec file.
3. **Your code** executes that command and hands the output back.
4. The model reads the result and decides the next action.
5. Repeat until it stops asking for tools.

That is the entire idea. The model never runs anything. It *asks*, your harness
executes, and the answer goes back into the conversation.

![The loop. Every arrow between the model and the tools passes through your code.](diagrams/ch1-agent-loop.png)

Two words worth keeping straight:

- **harness** (or scaffold) — the code holding the loop. Ordinary code.
- **agent** — harness + model together.

The harness, not the model, decides what is allowed to run. That is not a
detail: it is the whole security model, and in chapter 5 it is what lets this
thing run unattended.

---

## 2. One endpoint

Everything goes through a single HTTP call:

```
POST https://api.anthropic.com/v1/messages
x-api-key: sk-ant-...
anthropic-version: 2023-06-01
content-type: application/json
```

There is no session, no handle, no connection to keep alive. **The API is
stateless.** Each turn is an independent POST that happens to carry a longer
`messages` array than the last one. The server remembers nothing in between.

Which means the same client object serves a one-line classification and a
200-turn agent. It cannot tell the difference. **The agent exists entirely in
your loop.**

Hold on to that. In chapter 2 it is the reason a "subagent" turns out to be an
unglamorous thing: a second array.

---

## 3. The request body

```json
{
  "model": "claude-opus-5",
  "max_tokens": 16000,
  "system": "You are an evidence auditor for a code review record.",
  "tools": [
    {
      "name": "bash",
      "description": "Run a read-only shell command in the repository.",
      "input_schema": {
        "type": "object",
        "properties": { "command": { "type": "string" } },
        "required": ["command"]
      }
    }
  ],
  "messages": [
    {
      "role": "user",
      "content": "Verdict single-player-pong claims AC1 is proven by tests/e2e/court.spec.ts:20. Is it?"
    }
  ]
}
```

Four fields matter.

`system` sets standing instructions — the role, the rules, the definition of
done. It is not magic; it is text with a privileged position.

`tools` is a list of things the model may *ask* for, each with a JSON Schema.
This is a menu, not a grant of power. Advertising a `bash` tool does not give the
model a shell; it gives it a vocabulary for asking you to run one.

`messages` is the whole conversation so far, alternating `user` and `assistant`.
You resend all of it every turn, because the server kept nothing.

`max_tokens` caps the reply length. Set it too low and the model is cut off
mid-sentence — which, in a system that returns JSON, means a parse error rather
than a short answer. Around 16,000 is a sane default for a non-streaming call
like ours; the ceiling is far higher, but large values want streaming so the
request does not sit past an HTTP timeout.

### Thinking, and how hard to try

Two more fields belong in any request that asks for judgment, and this whole
project is judgment.

```typescript
thinking: { type: "adaptive" },
output_config: { effort: "high" },   // low | medium | high | xhigh | max
```

**Thinking** lets the model reason before it answers, and `adaptive` lets it
decide how much reasoning the question deserves. On the current Opus model it is
on by default, so the line above is documentation rather than instruction — but
write it anyway, because it stops the next reader wondering. (If you have seen
`budget_tokens` in older code, that is the previous generation's fixed-budget
form. It is removed here, and sending it returns a 400.)

**Effort** is the dial that replaced it: how much work to spend before
committing to an answer. It defaults to `high`.

Effort is worth understanding as a *cost lever with a quality curve*, because
chapter 4 will ask you to measure exactly that. Our two roles want different
settings, and the reason is the asymmetry chapter 3 works out: the auditor is
reading a test and following helpers, which is the hard part and deserves
`high`; a skeptic checking one named clause is narrower, and `medium` may hold.
Do not guess which — that guess is an ablation, and chapter 4 §5 runs it.

---

## 4. The response, and the only field that drives the loop

```json
{
  "id": "msg_01...",
  "stop_reason": "tool_use",
  "content": [
    { "type": "text", "text": "Let me read the cited line." },
    {
      "type": "tool_use",
      "id": "toolu_01...",
      "name": "bash",
      "input": { "command": "sed -n '20,44p' tests/e2e/court.spec.ts" }
    }
  ],
  "usage": { "input_tokens": 1204, "output_tokens": 88 }
}
```

`stop_reason` is the entire control flow of your program:

| `stop_reason` | Meaning | What your loop does |
|---|---|---|
| `end_turn` | It is finished talking | Exit the loop |
| `tool_use` | It wants a tool run | Execute it, append the result, call again |
| `max_tokens` | It was truncated | Raise the cap or shorten the task |
| `refusal` | It declined | Handle it; do not retry blindly |

Note what has *not* happened when `stop_reason` is `tool_use`: nothing has run.
The model has written down a command. Whether that command executes is your
decision, in your code, and you can refuse.

`content` is a list, not a string — text and tool-use blocks interleaved. And
`usage` is your bill, reported per call. Log it from the first day. Chapter 4
compares configurations by cost, and you cannot do that retroactively.

---

## 5. Context: the one constraint that shapes everything after

**Context** is everything you send on a single turn: system prompt, tool
definitions, and the full `messages` array. The **context window** is the hard
ceiling on that total — a large number, but the ceiling is not the interesting
part.

A **token** is the unit text is chopped into for billing and measurement, about
three-quarters of a word. Our numbers, for this repository:

| Thing | Size |
|---|---|
| One verdict's AC table | ~600 tokens |
| One cited test, with the helpers it calls | 400–1,500 tokens |
| One full audit of one citation | ~8–15k tokens |
| The whole `docs/work/` corpus | ~140k tokens (105,954 words) |

Two consequences, and the second is the one people miss.

**You resend everything, every turn.** A ten-turn agent does not send its tenth
message; it sends all ten. Cost grows with the square of conversation length,
not linearly.

**Judgment degrades long before the ceiling.** This is the important one. There
is no error when a context gets long. There is no exception to catch. The model
simply gets worse — it loses the thread of its instructions, and it starts
taking cues from its own earlier answers instead of from the evidence in front
of it. You cannot detect this by watching it run. You detect it by measuring it,
which is chapter 4, and you avoid it by never letting a context get long, which
is chapter 2.

---

## 6. The job, precisely

Before writing the agent, be exact about what it decides. Vagueness here is what
produces plausible garbage later.

The repository's quorum pipeline writes, for each unit of work, a
`docs/work/<slug>/verdict.md`. Inside is a table:

```
| AC | Met | Evidence |
|---|---|---|
| AC1 | yes | `tests/e2e/court.spec.ts:20` — 0–0 in the DOM, both paddles
       centred at 200–279, ball on the centre spot, the canvas byte-identical
       after 120 frames, and no sound recorded (the game never constructs an
       `AudioContext` before the start key). |
```

That row makes a **claim** and offers a **citation**. The unit of work for our
agent is exactly that pair.

The question is not "does the test pass" — the suite is green, and a green suite
says nothing about whether the right thing is being asserted. The question is:

> **Does the cited test actually prove the claim, or only something weaker?**

Four possible answers, and the middle two are the ones that earn the project:

- `supported` — the test asserts everything the claim says.
- `overstated` — the test asserts something real but weaker than the claim.
- `unsupported` — the citation does not bear on the claim at all.
- `unresolvable` — the file or line cannot be found.

::: {.callout-warning}
**Warning:** `unresolvable` is a trap, and it is worth seeing why now. A purely
mechanical check — does this path exist, is this line number within the file —
passes on **142 of the 152** citations here, and the other ten are just prose
that omitted the directory. Run that check and you will conclude the record is
clean. It is not. The defects are semantic, and no amount of path validation
finds them.
:::

---

## 7. The anatomy of a tool

A tool is three things: a name, a description, and an input schema.

```typescript
const BASH_TOOL = {
  name: "bash",
  description:
    "Run a read-only shell command in the repository root. " +
    "Use for sed, grep, cat, ls. Never modifies files.",
  input_schema: {
    type: "object",
    properties: {
      command: { type: "string", description: "The command to run." },
    },
    required: ["command"],
  },
};
```

The `description` is not documentation for you. It is the only thing the model
reads when deciding whether this tool fits the moment, and it is prompt text
with a job. "Run a command" gets you guesswork; the version above gets you `sed`
and `grep`.

### What `input_schema` actually is

It is **JSON Schema** — the ordinary, standardised vocabulary for describing the
shape of a JSON value. Nothing about it is specific to language models. It is the
same thing that validates a config file or an API payload, and the same shape
OpenAI's function calling and MCP tool definitions use, so this is portable
knowledge rather than one vendor's format.

Read the one above as a sentence: *this tool takes an object; that object has a
property called `command`, which is a string; `command` is mandatory.*

### It describes what comes back

This is the part worth being concrete about, because that name suggests
documentation and it is not. **It is the shape of the arguments the
model will hand you.** You declare it; the model fills it in; your handler reads
what arrives. Same shape at both ends.

![The round trip. You declare the shape, the model fills it in, your handler reads it.](diagrams/ch1-input-schema.png)

In code, all three steps:

```typescript
// 1. You declare the shape.
input_schema: {
  type: "object",
  properties: { command: { type: "string" } },
  required: ["command"],
}

// 2. The model sends one that fits, inside a tool_use block.
{
  type: "tool_use",
  id: "toolu_01...",
  name: "bash",
  input: { command: "sed -n '20,44p' tests/e2e/court.spec.ts" },
}

// 3. Your handler reads it — and `command` is a string because you said so.
const { command } = block.input as { command: string };
runBash(command, repoRoot);
```

Now the reason the outer `type` is always `"object"`: a tool call passes **named
arguments**, exactly like a function call with keyword parameters. `bash` is
being called with `command="…"`. A thing with named fields is, in JSON, an
object — so the top level is an object and `properties` lists the parameter
names. There is no form of tool that takes a single bare unnamed value.

The keywords worth knowing, all standard JSON Schema:

| Keyword | Does |
|---|---|
| `type` | `object`, `array`, `string`, `integer`, `number`, `boolean`, `null` |
| `properties` | the named parameters, each a schema in its own right |
| `required` | which of them must be present |
| `description` | prose — on the schema *and* on each property |
| `enum` / `const` | restrict to a fixed set, or a single value |
| `anyOf` / `allOf` | compose schemas |
| `$ref` / `$defs` | name a sub-schema and reuse it |
| `format` | `date`, `uri`, `email`, `uuid`, and similar |

Some of the wider standard is not supported:

- recursive schemas
- numeric bounds — `minimum`, `maximum`
- string lengths — `minLength`, `maxLength`
- `additionalProperties` set to anything other than `false`

The Python and TypeScript SDKs quietly strip unsupported constraints and check
them client-side, which is convenient and worth knowing about before you rely on
a `maximum` that never reached the API.

Note that `description` appears twice in that table, and both are prompt text. The
model reads the property descriptions the same way it reads the tool's. A
`command` property described as *"a read-only shell command; prefer sed with an
explicit line range over cat"* steers behaviour. One described as *"the command"*
does not.

### Guidance versus guarantee

The schema is not, by default, enforced. It is strong guidance: the model
conforms because it was trained to, and in practice it does, but nothing
validates the result before it reaches you. `input.command` arriving as a string
rather than as prose you have to parse is the normal case, not a promise.

To make it a promise, ask for one:

```typescript
const BASH_TOOL = {
  name: "bash",
  description: "...",
  strict: true,                         // <- the guarantee
  input_schema: {
    type: "object",
    properties: { command: { type: "string" } },
    required: ["command"],
    additionalProperties: false,        // <- required when strict
  },
};
```

`strict: true` constrains generation so the input provably validates. It costs a
one-time schema compilation on first use, cached for 24 hours afterwards, and it
requires `additionalProperties: false` and an explicit `required` list.

::: {.callout-tip}
**Pro Tip:** Turn it on for the `report` tool in §8 before you turn it on
anywhere else. That tool *is* the return value of the whole program, and its
`verdict` field is an `enum` of four strings that the rest of the pipeline
branches on. A `verdict` of `"mostly supported"` would be a plausible thing for a
model to write and a genuinely annoying thing to debug three chapters later.
:::

Executing it is your code, and it is the place to be paranoid:

```typescript
import { execFileSync } from "node:child_process";

function runBash(command: string, repoRoot: string): string {
  if (/[;&|><`$]/.test(command)) {
    return "REFUSED: shell metacharacters are not permitted.";
  }
  try {
    return execFileSync("/bin/sh", ["-c", command], {
      cwd: repoRoot,
      timeout: 10_000,
      maxBuffer: 1024 * 1024,
    }).toString();
  } catch (err) {
    return `ERROR: ${(err as Error).message}`;
  }
}
```

Three things there are deliberate, and all three come back in chapter 5.

**Errors are returned, not thrown.** A failed command is information the model
should see and route around — a wrong path, a bad line range. Throwing kills the
run over something recoverable.

**There is a timeout and a buffer cap.** An agent that asks for `cat` on a
minified bundle will otherwise blow up your context with one tool result.

**The command is filtered.** Not because the model is malicious, but because
this will eventually run unattended in CI, and "read-only" should be a property
of the harness rather than a hope about the prompt.

---

## 8. The loop

Everything above assembles into about forty lines. This is the whole program.

```typescript
import Anthropic from "@anthropic-ai/sdk";
import type { MessageParam, ToolUnion } from "@anthropic-ai/sdk/resources/messages";

const client = new Anthropic();   // credentials resolved from the environment

const SYSTEM = `You audit the evidence in a code review record.

You are given a CLAIM made by a judge's verdict and a CITATION of the form
path/to/file.ts:LINE that the verdict offers as proof.

Decide whether the cited test actually proves the claim.

Rules:
- Read the cited line and enough around it to see the whole test.
- Follow helper functions the test calls. A claim is often proven or lost
  inside a helper, not in the test body.
- A test that asserts something weaker than the claim is OVERSTATED, even if
  what it does assert is true and passing.
- Do not judge whether the test is a good test. Judge only whether it proves
  this claim.

Finish by calling the "report" tool exactly once. Do not answer in prose.`;

const REPORT_TOOL: ToolUnion = {
  name: "report",
  description: "Report the audit result. Call exactly once, at the end.",
  input_schema: {
    type: "object",
    properties: {
      verdict: {
        type: "string",
        enum: ["supported", "overstated", "unsupported", "unresolvable"],
      },
      why: { type: "string", description: "One or two sentences." },
      provenByTest: {
        type: "string",
        description: "What the test actually asserts, if weaker than the claim.",
      },
    },
    required: ["verdict", "why"],
  },
};

export async function auditCitation(
  claim: string,
  citation: string,
  repoRoot: string,
) {
  const messages: MessageParam[] = [
    { role: "user", content: `CLAIM: ${claim}\n\nCITATION: ${citation}` },
  ];

  for (let turn = 0; turn < 20; turn++) {
    const res = await client.messages.create({
      model: "claude-opus-5",
      max_tokens: 4000,
      system: SYSTEM,
      tools: [BASH_TOOL, REPORT_TOOL],
      messages,
    });

    messages.push({ role: "assistant", content: res.content });

    if (res.stop_reason !== "tool_use") {
      throw new Error(`stopped without reporting: ${res.stop_reason}`);
    }

    const results = [];
    for (const block of res.content) {
      if (block.type !== "tool_use") continue;

      if (block.name === "report") {
        return block.input;                       // <- the only success exit
      }

      const { command } = block.input as { command: string };
      results.push({
        type: "tool_result" as const,
        tool_use_id: block.id,
        content: runBash(command, repoRoot),
      });
    }

    messages.push({ role: "user", content: results });
  }

  throw new Error("turn limit reached without a report");
}
```

Four details in there are worth more than the rest.

**The answer comes back through a tool, not through prose.** `report` is a tool
the model never "runs" — reaching it *is* the return value. This is worth doing
from the start: the API validates the shape against the schema, so `verdict` is
one of four strings rather than a paragraph you have to parse and hope about.

**Tool results go in a `user` message.** That reads oddly the first time. The
roles are just labels for turn-taking; results of your execution come back on
the user side.

**Every tool-use block gets a result**, and all of them go back in *one* user
message. The model may ask for several commands in a single turn — parallel tool
use is on by default — and the `tool_result` block that answers each one is
matched to its request by `tool_use_id`:

```typescript
{
  type: "tool_result",
  tool_use_id: "toolu_01...",   // must echo the tool_use block's id
  content: "…command output…",
  is_error: false,              // optional; see below
}
```

Two ways to get this wrong, both quiet. Answer one of two requests and the next
call is malformed outright — that one at least fails loudly. Answer both but
split them across two user messages and everything *works*, while you have
taught the model that parallel calls come back awkwardly, so it stops making
them and your runs get slower for no visible reason.

And when a command fails, return the failure — `is_error: true`, with the
message as content. Do not drop the block and do not throw. A `sed` against a
path that moved is information the model can act on; silence is not.

**There is a turn limit, and running out of it is a failure.** Not a partial
success, not a shrug. This matters more than it looks, and it is the thread
chapter 2 pulls on.

The zero-argument `new Anthropic()` is not a placeholder waiting for a key. The
SDK resolves credentials from the environment in order — `ANTHROPIC_API_KEY`,
then `ANTHROPIC_AUTH_TOKEN`, then a profile left by `ant auth login` — so an
unset `ANTHROPIC_API_KEY` does not mean there are no credentials. Worth knowing
before chapter 5 puts this in CI and you go looking for the wrong thing.

---

## 9. Running it on the real case

```typescript
const result = await auditCitation(
  "AC1 met: 0–0 in the DOM, both paddles centred, the ball on the centre " +
  "spot, the canvas byte-identical after 120 frames, and no sound recorded " +
  "(the game never constructs an AudioContext before the start key).",
  "tests/e2e/court.spec.ts:20",
  process.cwd(),
);
```

The transcript, compressed:

```
turn 1  sed -n '20,44p' tests/e2e/court.spec.ts
        → the AC1 test. Asserts score, paddles, ball position, then:
             const court = await courtImage(page);
             await runFrames(page, 120);
             expect(await courtImage(page)).toBe(court);
             expect(await sounds(page)).toEqual([]);

turn 2  grep -n "export async function sounds" -A 6 tests/e2e/support/pong.ts
        → returns window.__sounds

turn 3  grep -n "__sounds\|AudioContext" tests/e2e/support/pong.ts
        → line 108: class RecordingAudioContext
          line 184: window.AudioContext = RecordingAudioContext
          __sounds is appended to when a sound is ASKED FOR

turn 4  report({
          verdict: "overstated",
          why: "The test asserts no sound was played. The harness replaces
                window.AudioContext with a recorder that logs play requests,
                so a game that constructs an AudioContext and plays nothing
                yields [] and passes. Construction is never observed.",
          provenByTest: "No sound is played before the start key."
        })
```

That is a real finding, and it is the first citation of the 152.

::: {.callout-insight}
**Key Insight:** The distinction is not pedantic here, which is what makes it a
defect rather than a quibble. This project's `README.md` explains that the court
is silent at rest *because browsers only allow sound to start from a gesture* —
so constructing an `AudioContext` before the first key is precisely the failure
the claim asserts is impossible, and precisely the one the test cannot see. The
record asserts the strong version. The suite proves the weak one.
:::

Four turns. Roughly 12,000 tokens. A few cents.

---

## 10. What this cost, and what it did not buy

You now have an agent that audits one citation, and it found a real defect on
the first one it looked at.

What you do not have is any reason to believe it.

Look again at how the loop ends. `report` was called, the object matched the
schema, the function returned. **The harness cannot tell the difference between
that and a fabrication.** Had the model never opened `pong.ts` and simply
asserted the same conclusion, every line of the program above would have behaved
identically, and the returned object would have looked exactly as convincing.

Stopping is not the same as succeeding.

That is the crack the rest of the series widens. Chapter 2 points this agent at
all 152 citations and discovers that the obvious way to do it is wrong. Chapter 3
is about getting a second opinion that is actually second. Chapter 4 is about
finding out whether any of it works.

*In the next chapter: one agent per citation, why that is not the same as one
agent for all of them, and how the orchestrator finds the work in the first
place.*
