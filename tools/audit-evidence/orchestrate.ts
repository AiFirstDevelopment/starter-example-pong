/**
 * The fan-out. Plain code — no model decides anything in this file.
 *
 * `mapBounded` knows nothing about auditing on purpose: it takes a list and a
 * worker, which is what lets the eval reuse it to run baselines and ablations
 * through exactly the same concurrency and failure accounting as production.
 */
import type Anthropic from '@anthropic-ai/sdk';
import { auditCitation } from './audit';
import { Spend } from './agent';
import { skeptic, weigh } from './skeptic';
import type { Citation, Refutation, Result } from './types';

export type Outcome<R> = { ok: true; value: R } | { ok: false; error: string };

/**
 * Runs `worker` over `items`, at most `concurrency` at a time.
 *
 * A worker that throws produces `{ ok: false }` rather than taking down the
 * run — but it is never dropped. The difference between a failure and a
 * success has to survive all the way to the report, because the output of this
 * tool is reassurance, and a tool that reassures by accident is worse than none.
 */
export async function mapBounded<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T) => Promise<R>,
): Promise<Outcome<R>[]> {
  const out: Outcome<R>[] = new Array(items.length);
  let cursor = 0;

  async function run(): Promise<void> {
    while (true) {
      const i = cursor++;
      if (i >= items.length) return;
      try {
        out[i] = { ok: true, value: await worker(items[i]) };
      } catch (err) {
        out[i] = { ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  }

  await Promise.all(
    Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, run),
  );

  return out;
}

export interface RunOptions {
  repoRoot: string;
  client: Anthropic;
  concurrency: number;
  spend: Spend;
  /** Skeptics per supported audit. 0 runs the chapter-2 baseline. */
  skeptics: number;
  skepticEffort: 'medium' | 'high';
}

/**
 * One citation all the way through: audit, then verify if it came back clean.
 *
 * Only `supported` audits get skeptics, and that is the expensive direction on
 * purpose. A false "overstated" costs a reviewer ten minutes; a false
 * "supported" leaves a defect in the record wearing a machine's endorsement.
 */
export async function auditOne(citation: Citation, o: RunOptions): Promise<Result> {
  const audit = await auditCitation(citation, o.repoRoot, o.spend, o.client);

  if (audit.verdict !== 'supported') {
    return { ...citation, ok: true, audit, confidence: 'problem' };
  }
  if (o.skeptics === 0) {
    return { ...citation, ok: true, audit, confidence: 'confirmed' };
  }

  const votes: Refutation[] = await Promise.all(
    Array.from({ length: o.skeptics }, () =>
      skeptic(citation, o.repoRoot, o.spend, o.client, o.skepticEffort),
    ),
  );

  return { ...citation, ok: true, audit, confidence: weigh(votes) };
}

/** The whole run. */
export async function auditAll(
  work: readonly Citation[],
  o: RunOptions,
): Promise<Result[]> {
  const outcomes = await mapBounded(work, o.concurrency, (c) => auditOne(c, o));

  return outcomes.map((outcome, i) =>
    outcome.ok ? outcome.value : { ...work[i], ok: false as const, error: outcome.error },
  );
}
