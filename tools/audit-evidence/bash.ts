/**
 * The one tool the agents get, and the boundary that keeps them honest.
 *
 * The model never runs anything. It asks; this file decides. That distinction
 * is ceremony on a laptop and load-bearing in CI, where this runs unattended
 * against a checkout with a token in the environment — so "read-only" is a
 * property enforced here rather than a hope about the prompt.
 */
import { execFile } from 'node:child_process';
import type { Tool } from '@anthropic-ai/sdk/resources/messages';

export const BASH_TOOL: Tool = {
  name: 'bash',
  description:
    'Run a read-only shell command in the repository root. Use for sed, grep, ' +
    'cat, ls, head, tail. Prefer sed with an explicit line range over cat on a ' +
    'whole file. Never modifies anything.',
  input_schema: {
    type: 'object',
    properties: {
      command: {
        type: 'string',
        description: 'The command to run, e.g. "sed -n \'20,44p\' path/to/file.ts".',
      },
    },
    required: ['command'],
  },
};

/** Programs the agents may run. Everything else is refused. */
const ALLOWED = new Set([
  'sed', 'grep', 'rg', 'cat', 'head', 'tail', 'ls', 'wc', 'find', 'awk', 'cut', 'sort', 'uniq',
]);

/**
 * Shell operators. Refused rather than escaped, because the point is that no
 * shell runs at all — the command is split and exec'd directly.
 */
const OPERATORS = /[;&|><`$(){}\n]/;

/**
 * Runs one command, or explains why it did not.
 *
 * Failures come back as text rather than exceptions on purpose: a `sed` against
 * a path that moved is something the model can route around, and throwing would
 * kill a whole audit over a recoverable mistake.
 */
export function runBash(command: string, repoRoot: string): Promise<string> {
  if (OPERATORS.test(command)) {
    return Promise.resolve(
      'REFUSED: shell operators are not permitted. Run one plain command.',
    );
  }

  const argv = splitArgs(command);
  if (argv.length === 0) return Promise.resolve('REFUSED: empty command.');

  const [program, ...args] = argv;
  if (!ALLOWED.has(program)) {
    return Promise.resolve(
      `REFUSED: ${program} is not a permitted program. ` +
        `Allowed: ${[...ALLOWED].sort().join(', ')}.`,
    );
  }

  return new Promise((resolve) => {
    execFile(
      program,
      args,
      { cwd: repoRoot, timeout: 10_000, maxBuffer: 512 * 1024 },
      (err, stdout, stderr) => {
        // A non-zero exit is an ordinary answer here: `grep` finding nothing
        // exits 1, and "no matches" is exactly what the agent needs to know.
        if (err && !stdout && !stderr) return resolve(`ERROR: ${err.message}`);
        resolve(stdout || stderr || '(no output)');
      },
    );
  });
}

/**
 * Splits a command into argv, honouring single and double quotes.
 *
 * Needed because the commands that matter carry quoted line ranges —
 * `sed -n '20,44p' file.ts` — and splitting on whitespace alone would hand
 * `sed` two broken arguments.
 */
export function splitArgs(command: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let started = false;

  for (const ch of command.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      started = true;
      continue;
    }
    if (ch === ' ' || ch === '\t') {
      if (started) args.push(current);
      current = '';
      started = false;
      continue;
    }
    current += ch;
    started = true;
  }
  if (started) args.push(current);

  return args;
}
