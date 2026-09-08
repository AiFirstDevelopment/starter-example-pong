import { describe, expect, it } from 'vitest';
import { mapBounded } from './orchestrate';
import { weigh } from './skeptic';

describe('mapBounded', () => {
  it('returns results in input order whatever order they finish in', async () => {
    const out = await mapBounded([30, 0, 10], 3, async (ms) => {
      await new Promise((r) => setTimeout(r, ms));
      return ms;
    });
    expect(out).toEqual([
      { ok: true, value: 30 },
      { ok: true, value: 0 },
      { ok: true, value: 10 },
    ]);
  });

  it('never exceeds the concurrency limit', async () => {
    let live = 0;
    let peak = 0;
    await mapBounded(Array.from({ length: 20 }, (_, i) => i), 4, async () => {
      peak = Math.max(peak, ++live);
      await new Promise((r) => setTimeout(r, 5));
      live--;
    });
    expect(peak).toBeLessThanOrEqual(4);
  });

  it('records a failure instead of losing the whole run', async () => {
    const out = await mapBounded([1, 2, 3], 2, async (n) => {
      if (n === 2) throw new Error('rate limited');
      return n;
    });
    expect(out[0]).toEqual({ ok: true, value: 1 });
    expect(out[1]).toEqual({ ok: false, error: 'rate limited' });
    expect(out[2]).toEqual({ ok: true, value: 3 });
  });

  it('does nothing, successfully, with no work', async () => {
    expect(await mapBounded([], 6, async () => 1)).toEqual([]);
  });
});

describe('weigh', () => {
  const yes = { refuted: true, why: '' };
  const no = { refuted: false, why: '' };

  it('confirms when no skeptic could refute', () => {
    expect(weigh([no, no])).toBe('confirmed');
  });

  it('overturns when every skeptic refuted', () => {
    expect(weigh([yes, yes])).toBe('overturned');
  });

  it('keeps disagreement as its own answer rather than taking a majority', () => {
    // Two careful readers disagreeing usually means the claim reads two ways,
    // which is the finding — not noise to be averaged away.
    expect(weigh([yes, no])).toBe('split');
  });
});
