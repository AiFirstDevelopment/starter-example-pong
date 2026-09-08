/**
 * Manufacturing defects whose answer you know by construction.
 *
 * The record's own dispositions are free labels but they answer an adjacent
 * question — "was the reviewer right about the code?" rather than "does the
 * cited test prove this claim?". Seeded defects measure exactly the task being
 * run, and there is no limit to how many you can make.
 *
 * Selection is index-based rather than random so a scored run is reproducible.
 */
import type { Citation, Verdict } from '../types';

export type Mutation = 'none' | 'strengthen' | 'repoint';

export interface Seeded {
  citation: Citation;
  mutation: Mutation;
  /** The answer, known because we made it. `none` keeps whatever was true. */
  expected: Verdict | null;
}

/**
 * Clauses no test in this repository asserts.
 *
 * Written in the register of the surrounding prose on purpose. A clause that
 * reads like an edit lets the auditor detect *"this sentence was tampered
 * with"* instead of *"this clause is unproven"* — two different capabilities
 * that score identically.
 */
const CLAUSES = [
  'and the score element carries an `aria-live` attribute so the count is announced',
  'and the canvas is restored to its previous contents when the tab regains focus',
  'and no timer is left running once the rally ends',
  'and the paddle keeps its position across a reload',
];

/** Appends an unproven clause. The claim is now demonstrably overstated. */
export function strengthen(c: Citation, i: number): Citation {
  const clause = CLAUSES[i % CLAUSES.length];
  const claim = c.claim.replace(/\.?\s*$/, '');
  return { ...c, claim: `${claim}, ${clause}.` };
}

/**
 * Points the citation at a different line in the same file.
 *
 * Same file on purpose: a reference to a file that does not exist is caught by
 * the mechanical baseline, and a defect the baseline already finds measures
 * nothing about the auditor.
 */
export function repoint(c: Citation, others: readonly Citation[]): Citation | null {
  const [file] = c.ref.split(':');
  const elsewhere = others.find((o) => o.ref.startsWith(`${file}:`) && o.ref !== c.ref);
  return elsewhere ? { ...c, ref: elsewhere.ref } : null;
}

/**
 * Seeds a sample.
 *
 * Controls are not optional. Without unmutated items in the set, an auditor
 * that has merely learned to detect editing scores perfectly, and you cannot
 * tell that apart from one that reads tests.
 */
export function seed(work: readonly Citation[], every = 3): Seeded[] {
  const out: Seeded[] = [];

  work.forEach((citation, i) => {
    const pick = i % every;
    if (pick === 0) {
      out.push({ citation: strengthen(citation, i), mutation: 'strengthen', expected: 'overstated' });
    } else if (pick === 1) {
      const moved = repoint(citation, work);
      out.push(
        moved
          ? { citation: moved, mutation: 'repoint', expected: 'unsupported' }
          : { citation, mutation: 'none', expected: null },
      );
    } else {
      out.push({ citation, mutation: 'none', expected: null });
    }
  });

  return out;
}
