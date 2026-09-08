import { describe, expect, it } from 'vitest';
import { exitCode, headline, needsAttention, summarise } from './report';
import type { Confidence, Result } from './types';

const base = { slug: 's', criterion: 'AC1', claim: 'c', ref: 'a/b.ts:1' };
const ok = (confidence: Confidence): Result => ({
  ...base,
  ok: true,
  audit: { verdict: 'supported', why: 'w' },
  confidence,
});
const failed: Result = { ...base, ok: false, error: 'rate limited' };

describe('summarise', () => {
  it('counts each confidence separately', () => {
    const s = summarise([ok('confirmed'), ok('confirmed'), ok('split'), ok('overturned'), ok('problem')]);
    expect(s).toEqual({
      discovered: 5, confirmed: 2, overturned: 1, split: 1, problem: 1, notAudited: 0,
    });
  });

  it('counts an unaudited citation as unaudited, not as clean', () => {
    // The failure this tool must never have: reporting a record as checked
    // when part of it was never read.
    const s = summarise([ok('confirmed'), failed]);
    expect(s.notAudited).toBe(1);
    expect(s.confirmed).toBe(1);
    expect(s.discovered).toBe(2);
  });
});

describe('headline', () => {
  it('shouts the number that must not be mistaken for a clean bill', () => {
    expect(headline(summarise([failed]))).toContain('1 NOT AUDITED');
  });
});

describe('exitCode', () => {
  it('is zero only when everything was audited and nothing was overturned', () => {
    expect(exitCode(summarise([ok('confirmed')]))).toBe(0);
  });

  it('fails the run when anything went unaudited', () => {
    expect(exitCode(summarise([ok('confirmed'), failed]))).toBe(1);
  });

  it('fails the run when a skeptic overturned an audit', () => {
    expect(exitCode(summarise([ok('overturned')]))).toBe(1);
  });

  it('does not fail on ambiguity a person should read', () => {
    // A check that goes red on every ambiguous claim trains people to ignore it.
    expect(exitCode(summarise([ok('split'), ok('problem')]))).toBe(0);
  });
});

describe('needsAttention', () => {
  it('is everything except a confirmed audit', () => {
    const results = [ok('confirmed'), ok('split'), ok('problem'), failed];
    expect(needsAttention(results)).toHaveLength(3);
  });
});
