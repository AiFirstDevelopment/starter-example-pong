/**
 * Scoring, with the positive class written down.
 *
 *   POSITIVE = the cited test does not prove the claim
 *              (verdict `overstated` or `unsupported`)
 *
 * Everything below is ambiguous until that sentence exists, which is why it is
 * a constant here rather than a convention in someone's head.
 */
import type { Verdict } from '../types';

export const isPositive = (v: Verdict): boolean =>
  v === 'overstated' || v === 'unsupported';

export interface Scored {
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
  /** Never folded into a denominator. See `notAudited` below. */
  notAudited: number;
}

export interface Rates {
  precision: number;
  recall: number;
  notAudited: number;
}

export function tally(
  items: readonly { expected: Verdict | null; got: Verdict | null }[],
): Scored {
  const s: Scored = {
    truePositive: 0,
    falsePositive: 0,
    trueNegative: 0,
    falseNegative: 0,
    notAudited: 0,
  };

  for (const { expected, got } of items) {
    if (got === null) {
      s.notAudited++;
      continue;
    }
    if (expected === null) continue; // an unlabelled control contributes no cell

    const should = isPositive(expected);
    const did = isPositive(got);
    if (should && did) s.truePositive++;
    else if (!should && did) s.falsePositive++;
    else if (should && !did) s.falseNegative++;
    else s.trueNegative++;
  }

  return s;
}

/**
 * Rates, with zero denominators reported as zero rather than NaN.
 *
 * `notAudited` is a count, not a rate, and it is returned alongside the rates
 * so that no caller can quote a precision figure without also holding the
 * number of items that precision was never computed over.
 */
export function rates(s: Scored): Rates {
  const flagged = s.truePositive + s.falsePositive;
  const real = s.truePositive + s.falseNegative;
  return {
    precision: flagged === 0 ? 0 : s.truePositive / flagged,
    recall: real === 0 ? 0 : s.truePositive / real,
    notAudited: s.notAudited,
  };
}

export function format(r: Rates): string {
  return (
    `precision ${r.precision.toFixed(2)} · recall ${r.recall.toFixed(2)}` +
    (r.notAudited > 0 ? ` · ${r.notAudited} NOT AUDITED` : '')
  );
}
