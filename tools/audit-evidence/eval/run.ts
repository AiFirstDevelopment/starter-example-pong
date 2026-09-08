#!/usr/bin/env node
/**
 * The eval: run the pipeline over seeded defects and score it against
 * configurations that are cheaper, so a number exists to defend.
 *
 *   npx tsx tools/audit-evidence/eval/run.ts --sample 30
 *
 * A score with nothing to compare against is decoration. The configurations
 * below are the ones worth knowing: the cheap baseline that might already be
 * good enough, and the two levers that cost the most.
 */
import Anthropic from '@anthropic-ai/sdk';
import { Spend } from '../agent';
import { discover } from '../discover';
import { mapBounded } from '../orchestrate';
import { auditOne } from '../orchestrate';
import type { Verdict } from '../types';
import { seed, type Seeded } from './seed';
import { format, rates, tally } from './score';

interface Config {
  name: string;
  skeptics: number;
  skepticEffort: 'medium' | 'high';
}

const CONFIGS: Config[] = [
  { name: 'fan-out only, no skeptics', skeptics: 0, skepticEffort: 'high' },
  { name: 'fan-out + 1 skeptic', skeptics: 1, skepticEffort: 'high' },
  { name: 'fan-out + 2 skeptics', skeptics: 2, skepticEffort: 'high' },
  { name: 'fan-out + 2 skeptics @ medium', skeptics: 2, skepticEffort: 'medium' },
];

async function score(items: Seeded[], config: Config, repoRoot: string, client: Anthropic) {
  const spend = new Spend(20_000_000);

  const outcomes = await mapBounded(items, 6, (item) =>
    auditOne(item.citation, {
      repoRoot,
      client,
      concurrency: 1,
      spend,
      skeptics: config.skeptics,
      skepticEffort: config.skepticEffort,
    }),
  );

  const graded = outcomes.map((o, i) => ({
    expected: items[i].expected,
    // A skeptic overturning a `supported` audit counts as flagging it: the
    // pipeline's answer is the pipeline's answer, not the first agent's.
    got: !o.ok
      ? null
      : o.value.ok
        ? ((o.value.confidence === 'overturned' ? 'overstated' : o.value.audit.verdict) as Verdict)
        : null,
  }));

  return { rates: rates(tally(graded)), tokens: spend.total };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const sampleAt = argv.indexOf('--sample');
  const sampleSize = sampleAt >= 0 ? Number(argv[sampleAt + 1]) : 30;

  const repoRoot = process.cwd();
  const work = await discover(repoRoot);
  const items = seed(work).slice(0, sampleSize);
  const labelled = items.filter((i) => i.expected !== null).length;

  console.log(
    `${items.length} items, ${labelled} with a known answer ` +
      `(${items.length - labelled} controls)\n`,
  );

  const client = new Anthropic({ maxRetries: 0 });
  let baseline: number | null = null;

  for (const config of CONFIGS) {
    const { rates: r, tokens } = await score(items, config, repoRoot, client);
    baseline ??= tokens;
    const cost = baseline === 0 ? '' : ` · ${(tokens / baseline).toFixed(1)}x tokens`;
    console.log(`${config.name.padEnd(32)} ${format(r)}${cost}`);
  }

  console.log(
    '\nRecall is the number this system lives on: a false clean bill leaves a ' +
      'defect in the record wearing an endorsement.',
  );
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
