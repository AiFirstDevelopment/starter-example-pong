/**
 * The agent loop: the only file that talks to the model.
 *
 * Everything else in this tool is deterministic and testable without a network
 * or a key. Keeping the model behind one door is what makes that true, and it
 * is where the boundary should be — the bugs live in parsing verdict tables and
 * in miscounting failures, not in here.
 *
 * One loop serves both roles. An auditor and a skeptic differ only in their
 * system prompt and in the shape they finish with, so the loop takes both.
 */
import Anthropic from '@anthropic-ai/sdk';
import type {
  MessageParam,
  Tool,
  ToolResultBlockParam,
} from '@anthropic-ai/sdk/resources/messages';
import { BASH_TOOL, runBash } from './bash';

/** The model this tool is measured against. Pinned, never a floating alias. */
export const MODEL = 'claude-opus-5';

const MAX_TURNS = 20;

/** Accumulated token spend, so a runaway loop costs a ceiling rather than an invoice. */
export class Spend {
  private used = 0;
  constructor(private readonly ceiling: number) {}
  add(input: number, output: number): void {
    this.used += input + output;
  }
  get total(): number {
    return this.used;
  }
  check(): void {
    if (this.used > this.ceiling) {
      throw new Error(`spend ceiling reached: ${this.used} > ${this.ceiling} tokens`);
    }
  }
}

export interface AgentOptions {
  system: string;
  /** The tool the model must call to finish. Reaching it is the return value. */
  finish: Tool;
  task: string;
  repoRoot: string;
  spend: Spend;
  client: Anthropic;
  /** `high` for the auditor; `medium` is worth ablating for skeptics. */
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
}

/**
 * Runs one agent to completion and returns whatever it passed to `finish`.
 *
 * Throws if it never finishes. Running out of turns is a failure, not a partial
 * success — a caller that treated it as "nothing found" would report a clean
 * record it never actually read.
 */
export async function runAgent(opts: AgentOptions): Promise<unknown> {
  const { system, finish, task, repoRoot, spend, client } = opts;
  const messages: MessageParam[] = [{ role: 'user', content: task }];

  for (let turn = 0; turn < MAX_TURNS; turn++) {
    spend.check();

    const res = await withRetry(() =>
      client.messages.create({
        model: MODEL,
        max_tokens: 4000,
        // Cached: this prefix is byte-identical on every call of this role.
        system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
        tools: [BASH_TOOL, finish],
        output_config: { effort: opts.effort ?? 'high' },
        messages,
      }),
    );

    spend.add(res.usage.input_tokens, res.usage.output_tokens);
    messages.push({ role: 'assistant', content: res.content });

    if (res.stop_reason !== 'tool_use') {
      throw new Error(`stopped without finishing: ${res.stop_reason}`);
    }

    // Every tool_use block gets a result, and they all go back in ONE user
    // message. Splitting them teaches the model to stop making parallel calls.
    const results: ToolResultBlockParam[] = [];
    for (const block of res.content) {
      if (block.type !== 'tool_use') continue;

      if (block.name === finish.name) return block.input;

      const { command } = block.input as { command: string };
      const output = await runBash(command, repoRoot);
      results.push({
        type: 'tool_result',
        tool_use_id: block.id,
        content: output,
        is_error: output.startsWith('ERROR:') || output.startsWith('REFUSED:'),
      });
    }

    if (results.length === 0) throw new Error('tool_use with no runnable block');
    messages.push({ role: 'user', content: results });
  }

  throw new Error(`turn limit (${MAX_TURNS}) reached without finishing`);
}

/**
 * Retries the transient failures and nothing else.
 *
 * The SDK already retries twice on 408/409/429/5xx with its own backoff, which
 * is why `maxRetries: 0` is set on the client in `cli.ts` — two layers of
 * exponential backoff produce a run that takes an hour for no visible reason.
 */
async function withRetry<T>(fn: () => Promise<T>, attempts = 5): Promise<T> {
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (err) {
      const status = (err as { status?: number }).status;
      const retryable = status === 429 || status === 529 || (status ?? 0) >= 500;
      if (!retryable || i >= attempts - 1) throw err;

      // Jitter is not decoration: without it, workers that hit a limit together
      // retry together, forever, in a synchronised wave.
      const backoff = 2 ** i * 1000 + Math.random() * 1000;
      await new Promise((r) => setTimeout(r, backoff));
    }
  }
}
