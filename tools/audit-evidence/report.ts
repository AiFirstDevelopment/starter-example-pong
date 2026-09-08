/**
 * Turning results into something a person acts on, and an exit code CI acts on.
 */
import type { Result } from './types';

export interface Summary {
  discovered: number;
  confirmed: number;
  overturned: number;
  split: number;
  problem: number;
  notAudited: number;
}

export function summarise(results: readonly Result[]): Summary {
  const s: Summary = {
    discovered: results.length,
    confirmed: 0,
    overturned: 0,
    split: 0,
    problem: 0,
    notAudited: 0,
  };
  for (const r of results) {
    if (!r.ok) s.notAudited++;
    else s[r.confidence]++;
  }
  return s;
}

/**
 * The headline.
 *
 * Not-audited is on the end and in capitals because it is the number that must
 * never be mistaken for a clean bill. A run that could not reach forty
 * citations has not found the record to be in good shape; it has found nothing
 * about them at all.
 */
export function headline(s: Summary): string {
  return (
    `${s.discovered} discovered · ${s.confirmed} confirmed · ` +
    `${s.overturned} overturned · ${s.split} split · ${s.problem} problems · ` +
    `${s.notAudited} NOT AUDITED`
  );
}

/** Anything a person needs to open a file over. */
export function needsAttention(results: readonly Result[]): Result[] {
  return results.filter((r) => !r.ok || r.confidence !== 'confirmed');
}

export function detail(r: Result): string {
  const where = `${r.slug} ${r.criterion} → ${r.ref}`;
  if (!r.ok) return `  NOT AUDITED  ${where}\n               ${r.error}`;
  const proven = r.audit.provenByTest ? `\n               proves only: ${r.audit.provenByTest}` : '';
  return `  ${r.confidence.padEnd(11)}${where}\n               ${r.audit.why}${proven}`;
}

/**
 * Non-zero when anything went unaudited, or when a skeptic overturned an audit.
 *
 * `split` and `problem` do not fail the run: they are for a person to read, and
 * a check that goes red on every ambiguous claim trains people to ignore it.
 */
export function exitCode(s: Summary): number {
  return s.notAudited > 0 || s.overturned > 0 ? 1 : 0;
}
