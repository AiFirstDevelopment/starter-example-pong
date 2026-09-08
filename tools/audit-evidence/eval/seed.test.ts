import { describe, expect, it } from 'vitest';
import { repoint, seed, strengthen } from './seed';
import type { Citation } from '../types';

const c = (ref: string, claim = 'The court is still and silent.'): Citation =>
  ({ slug: 's', criterion: 'AC1', claim, ref });

describe('strengthen', () => {
  it('adds a clause the test cannot be asserting', () => {
    const out = strengthen(c('a/b.ts:1'), 0);
    expect(out.claim).toContain('aria-live');
    expect(out.claim.length).toBeGreaterThan(c('a/b.ts:1').claim.length);
  });

  it('does not leave the original full stop stranded mid-sentence', () => {
    expect(strengthen(c('a/b.ts:1'), 0).claim).not.toContain('silent., ');
  });

  it('leaves the citation alone — only the claim moves', () => {
    expect(strengthen(c('a/b.ts:1'), 0).ref).toBe('a/b.ts:1');
  });
});

describe('repoint', () => {
  it('moves the citation to another line in the same file', () => {
    const moved = repoint(c('a/b.ts:1'), [c('a/b.ts:1'), c('a/b.ts:99')]);
    // Same file on purpose: a missing file is caught by the mechanical
    // baseline, so it would measure nothing about the auditor.
    expect(moved?.ref).toBe('a/b.ts:99');
  });

  it('declines rather than inventing a line when the file is cited once', () => {
    expect(repoint(c('a/b.ts:1'), [c('a/b.ts:1'), c('other/z.ts:4')])).toBeNull();
  });
});

describe('seed', () => {
  it('includes unmutated controls', () => {
    // Without controls, an auditor that has only learned to detect editing
    // scores perfectly and you cannot tell it apart from one that reads tests.
    const out = seed([c('a/b.ts:1'), c('a/b.ts:2'), c('a/b.ts:3'), c('a/b.ts:4')]);
    expect(out.some((s) => s.mutation === 'none')).toBe(true);
    expect(out.some((s) => s.mutation !== 'none')).toBe(true);
  });

  it('knows the answer for every defect it seeded', () => {
    for (const s of seed([c('a/b.ts:1'), c('a/b.ts:2'), c('a/b.ts:3')])) {
      if (s.mutation === 'strengthen') expect(s.expected).toBe('overstated');
      if (s.mutation === 'repoint') expect(s.expected).toBe('unsupported');
      if (s.mutation === 'none') expect(s.expected).toBeNull();
    }
  });

  it('is reproducible', () => {
    const work = [c('a/b.ts:1'), c('a/b.ts:2'), c('a/b.ts:3')];
    expect(seed(work)).toEqual(seed(work));
  });
});
