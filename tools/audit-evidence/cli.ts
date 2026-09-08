#!/usr/bin/env node
/**
 * Entry point.
 *
 *   npx tsx tools/audit-evidence/cli.ts --dry-run
 *   npx tsx tools/audit-evidence/cli.ts --mechanical
 *   npx tsx tools/audit-evidence/cli.ts --changed-since origin/main
 *
 * The first two need no API key: `--dry-run` shows what would be audited, and
 * `--mechanical` runs the baseline the real audit has to beat.
 */
import { execFileSync } from 'node:child_process';
import Anthropic from '@anthropic-ai/sdk';
import { Spend } from './agent';
import { discover } from './discover';
import { mechanicalCheck } from './mechanical';
import { auditAll } from './orchestrate';
import { detail, exitCode, headline, needsAttention, summarise } from './report';
import type { Citation } from './types';

interface Args {
  dryRun: boolean;
  mechanical: boolean;
  changedSince?: string;
  concurrency: number;
  skeptics: number;
  skepticEffort: 'medium' | 'high';
  ceiling: number;
  limit?: number;
}

function parseArgs(argv: string[]): Args {
  const a: Args = {
    dryRun: argv.includes('--dry-run'),
    mechanical: argv.includes('--mechanical'),
    concurrency: 6,
    skeptics: 2,
    skepticEffort: 'high',
    ceiling: 5_000_000,
  };
  const value = (flag: string): string | undefined => {
    const i = argv.indexOf(flag);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const num = (flag: string): number | undefined => {
    const v = value(flag);
    return v === undefined ? undefined : Number(v);
  };

  a.changedSince = value('--changed-since');
  a.concurrency = num('--concurrency') ?? a.concurrency;
  a.skeptics = num('--skeptics') ?? a.skeptics;
  a.ceiling = num('--ceiling') ?? a.ceiling;
  a.limit = num('--limit');
  if (value('--skeptic-effort') === 'medium') a.skepticEffort = 'medium';
  return a;
}

/**
 * Which citations a run covers.
 *
 * A citation can rot without its verdict being touched at all — someone edits a
 * test and the claim it proved quietly stops being proved — so a changed test
 * file pulls in every citation that points at it, not just the verdicts that
 * changed.
 */
export function selectChanged(work: Citation[], touched: ReadonlySet<string>): Citation[] {
  return work.filter(
    (c) =>
      touched.has(`docs/work/${c.slug}/verdict.md`) ||
      touched.has(c.ref.split(':')[0]),
  );
}

function touchedSince(ref: string, repoRoot: string): Set<string> {
  const out = execFileSync('git', ['diff', '--name-only', `${ref}...HEAD`], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  return new Set(out.split('\n').filter(Boolean));
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const repoRoot = process.cwd();

  let work = await discover(repoRoot);
  const total = work.length;
  const verdicts = new Set(work.map((c) => c.slug)).size;

  if (args.changedSince) work = selectChanged(work, touchedSince(args.changedSince, repoRoot));
  if (args.limit !== undefined) work = work.slice(0, args.limit);

  console.log(`discovered ${total} citations in ${verdicts} verdicts`);
  if (work.length !== total) console.log(`selected ${work.length} for this run`);

  if (args.dryRun) {
    for (const c of work) console.log(`  ${c.slug} ${c.criterion} → ${c.ref}`);
    return;
  }

  if (args.mechanical) {
    const checked = await mechanicalCheck(work, repoRoot);
    const bad = checked.filter((r) => !r.resolves);
    console.log(`\nmechanical baseline: ${checked.length - bad.length}/${checked.length} resolve`);
    for (const r of bad) console.log(`  ${r.citation.slug} ${r.citation.ref} — ${r.reason}`);
    console.log(
      '\nResolving is not the same as being true. This baseline cannot see a ' +
        'claim that overstates what its test asserts.',
    );
    return;
  }

  // maxRetries: 0 because agent.ts owns the retry policy. Two layers of
  // exponential backoff produce a run that takes an hour for no visible reason.
  const client = new Anthropic({ maxRetries: 0 });
  const spend = new Spend(args.ceiling);

  const results = await auditAll(work, {
    repoRoot,
    client,
    concurrency: args.concurrency,
    spend,
    skeptics: args.skeptics,
    skepticEffort: args.skepticEffort,
  });

  const summary = summarise(results);
  console.log(`\n${headline(summary)}`);
  console.log(`${spend.total.toLocaleString()} tokens\n`);

  for (const r of needsAttention(results)) console.log(detail(r));

  process.exitCode = exitCode(summary);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
