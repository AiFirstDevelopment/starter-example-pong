import { describe, expect, it } from 'vitest';
import { runBash, splitArgs } from './bash';

describe('splitArgs', () => {
  it('keeps a quoted line range together', () => {
    expect(splitArgs("sed -n '20,44p' tests/e2e/court.spec.ts")).toEqual([
      'sed', '-n', '20,44p', 'tests/e2e/court.spec.ts',
    ]);
  });

  it('handles double quotes and repeated spaces', () => {
    expect(splitArgs('grep -n  "export async function"  a.ts')).toEqual([
      'grep', '-n', 'export async function', 'a.ts',
    ]);
  });

  it('keeps an empty quoted argument', () => {
    expect(splitArgs("grep '' a.ts")).toEqual(['grep', '', 'a.ts']);
  });
});

describe('runBash', () => {
  it('runs a permitted read', async () => {
    const out = await runBash("sed -n '1,1p' package.json", process.cwd());
    expect(out.trim()).toBe('{');
  });

  it('refuses a program that is not on the allowlist', async () => {
    expect(await runBash('rm -rf .', process.cwd())).toMatch(/^REFUSED: rm/);
  });

  it('refuses shell operators rather than escaping them', async () => {
    for (const cmd of ['cat a.ts | grep x', 'cat a.ts; rm b', 'cat $(ls)', 'cat a > b']) {
      expect(await runBash(cmd, process.cwd())).toMatch(/^REFUSED: shell operators/);
    }
  });

  it('returns a failure as text rather than throwing', async () => {
    const out = await runBash('cat no/such/file.ts', process.cwd());
    expect(out).toMatch(/No such file|ERROR/);
  });

  it('reports no matches as an ordinary answer', async () => {
    // grep exits 1 when it finds nothing, and "nothing" is what the agent needs.
    await expect(runBash('grep zzzznope package.json', process.cwd())).resolves.toBeTruthy();
  });
});
