import { describe, expect, it } from 'vitest';
import { citationsIn, discover } from './discover';

const ROW = (criterion: string, evidence: string) => `| ${criterion} | yes | ${evidence} |`;

describe('citationsIn', () => {
  it('reads a claim and its citation out of a verdict row', () => {
    const found = citationsIn('single-player-pong', ROW('AC1', '`tests/e2e/court.spec.ts:20` — a still, silent court.'));

    expect(found).toHaveLength(1);
    expect(found[0].slug).toBe('single-player-pong');
    expect(found[0].criterion).toBe('AC1');
    expect(found[0].ref).toBe('tests/e2e/court.spec.ts:20');
    expect(found[0].claim).toContain('still, silent court');
  });

  it('keeps digits in the path', () => {
    // The first bug this file had: a character class without 0-9 truncates
    // every reference under tests/e2e/ to "e/…", which resolves to nothing.
    const found = citationsIn('slug', ROW('AC1', '`tests/e2e/court.spec.ts:20`'));
    expect(found[0].ref).toBe('tests/e2e/court.spec.ts:20');
  });

  it('treats each citation in one row as its own unit of work', () => {
    const found = citationsIn('slug', ROW('AC2', '`a/b.spec.ts:44` (serve) and `a/b.spec.ts:71` (W/S)'));
    expect(found.map((c) => c.ref)).toEqual(['a/b.spec.ts:44', 'a/b.spec.ts:71']);
    expect(found[0].claim).toBe(found[1].claim);
  });

  it('does not repeat a line the same row cites twice', () => {
    const found = citationsIn('slug', ROW('AC1', '`a/b.spec.ts:44` … see `a/b.spec.ts:44`'));
    expect(found).toHaveLength(1);
  });

  it('reads finding rows as well as acceptance criteria', () => {
    expect(citationsIn('slug', '| F3 | correctness | major | `x/y.ts:9` |')).toHaveLength(1);
  });

  it('ignores rows that are not work', () => {
    const notWork = ['| AC | Met | Evidence |', '|---|---|---|', 'prose about `a/b.ts:12`', ''].join('\n');
    expect(citationsIn('slug', notWork)).toEqual([]);
  });

  it('finds no citation in a row that cites nothing', () => {
    expect(citationsIn('slug', ROW('AC4', 'met by inspection; no test'))).toEqual([]);
  });
});

describe('discover', () => {
  it('reads the real corpus, and finds work in it', async () => {
    const found = await discover(process.cwd());
    const slugs = new Set(found.map((c) => c.slug));

    expect(found.length).toBeGreaterThan(100);
    expect(slugs.size).toBeGreaterThan(5);
    expect(slugs.has('single-player-pong')).toBe(true);

    // The worked example the book is built on.
    expect(found).toContainEqual(
      expect.objectContaining({
        slug: 'single-player-pong',
        criterion: 'AC1',
        ref: 'tests/e2e/court.spec.ts:20',
      }),
    );
  });

  it('is empty rather than broken when there is no docs/work', async () => {
    expect(await discover('/nonexistent-repo-root')).toEqual([]);
  });
});
