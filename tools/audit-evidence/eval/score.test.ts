import { describe, expect, it } from 'vitest';
import { isPositive, rates, tally } from './score';

describe('isPositive', () => {
  it('is true exactly when the test does not prove the claim', () => {
    expect(isPositive('overstated')).toBe(true);
    expect(isPositive('unsupported')).toBe(true);
    expect(isPositive('supported')).toBe(false);
  });
});

describe('tally and rates', () => {
  it('scores a perfect run', () => {
    const r = rates(tally([
      { expected: 'overstated', got: 'overstated' },
      { expected: 'supported', got: 'supported' },
    ]));
    expect(r.precision).toBe(1);
    expect(r.recall).toBe(1);
  });

  it('separates missing a defect from raising a false alarm', () => {
    const s = tally([
      { expected: 'overstated', got: 'supported' },  // missed
      { expected: 'supported', got: 'overstated' },  // false alarm
    ]);
    expect(s.falseNegative).toBe(1);
    expect(s.falsePositive).toBe(1);
    expect(rates(s)).toMatchObject({ precision: 0, recall: 0 });
  });

  it('never folds an unaudited item into a denominator', () => {
    // An eval that quietly drops failures reports the precision of the subset
    // that happened to work.
    const r = rates(tally([
      { expected: 'overstated', got: 'overstated' },
      { expected: 'overstated', got: null },
    ]));
    expect(r.recall).toBe(1);
    expect(r.notAudited).toBe(1);
  });

  it('lets an unlabelled control contribute no cell', () => {
    const s = tally([{ expected: null, got: 'supported' }]);
    expect(s).toMatchObject({ truePositive: 0, falsePositive: 0, trueNegative: 0, falseNegative: 0 });
  });

  it('reports zero rather than NaN when nothing was flagged', () => {
    expect(rates(tally([{ expected: 'supported', got: 'supported' }]))).toMatchObject({
      precision: 0, recall: 0,
    });
  });
});
