/**
 * Finds the work.
 *
 * The orchestrator is never handed a list of citations. It looks, on every run,
 * at whatever verdicts exist right now — so a work item that finishes
 * adjudicating tomorrow is audited on the next run with nothing to update here.
 * A hardcoded list would be correct only on the day it was written.
 *
 * Verdicts are markdown, so this is markdown parsing, and it is deliberately
 * forgiving: a row it cannot read is a row it skips, not a crash. The corpus is
 * written by hand and the shapes drift.
 */
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Citation } from './types';

/**
 * A `path/to/file.ts:LINE` reference, optionally wrapped in backticks.
 *
 * The character class includes digits because the paths that matter contain
 * them — `tests/e2e/` is the most-cited directory in the corpus, and a class of
 * `[\w./-]` without them silently truncates every reference under it to
 * `e/…`, which then resolves to nothing. That is not hypothetical; it is the
 * first bug this file had.
 */
const REF = /`?([A-Za-z0-9][A-Za-z0-9/._-]*\.ts):(\d+)`?/g;

/**
 * A verdict table row: `| AC1 | yes | evidence… |`.
 *
 * Only rows keyed by an acceptance criterion or a finding are work. The header
 * and separator rows fall out because they do not match the key.
 */
const ROW = /^\|\s*(AC\d+|F\d+)\s*\|([^|]*)\|(.*)\|\s*$/;

/** Every citation in every verdict, as of right now. */
export async function discover(repoRoot: string): Promise<Citation[]> {
  const workRoot = join(repoRoot, 'docs', 'work');
  const found: Citation[] = [];

  let slugs: string[];
  try {
    slugs = (await readdir(workRoot, { withFileTypes: true }))
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return found; // no docs/work at all — nothing to audit, not an error
  }

  for (const slug of slugs) {
    let text: string;
    try {
      text = await readFile(join(workRoot, slug, 'verdict.md'), 'utf8');
    } catch {
      continue; // planned or built but not yet adjudicated
    }
    found.push(...citationsIn(slug, text));
  }

  return found;
}

/** The citations in one verdict's text. Exported for the unit tests. */
export function citationsIn(slug: string, text: string): Citation[] {
  const found: Citation[] = [];

  for (const line of text.split('\n')) {
    const row = ROW.exec(line);
    if (!row) continue;

    const [, criterion, , evidence] = row;
    const claim = evidence.trim();

    // A row may cite several tests for one claim. Each is its own unit of
    // work: they can be individually right or wrong about the same sentence.
    const seen = new Set<string>();
    for (const [, file, lineNo] of claim.matchAll(REF)) {
      const ref = `${file}:${lineNo}`;
      if (seen.has(ref)) continue; // a row that cites the same line twice
      seen.add(ref);
      found.push({ slug, criterion, claim, ref });
    }
  }

  return found;
}
