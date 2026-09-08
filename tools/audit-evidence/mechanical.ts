/**
 * The baseline the whole project has to beat: does the path exist, is the line
 * in range.
 *
 * It is here to be run, not just described. On this repository it passes almost
 * everything and finds no real defect — including the one the tool exists to
 * catch, whose line number is perfectly accurate. That is the point: the cheap
 * check is not merely weaker than an audit, it is actively reassuring while
 * being blind.
 */
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Citation } from './types';

export interface MechanicalResult {
  citation: Citation;
  resolves: boolean;
  reason?: string;
}

export async function mechanicalCheck(
  work: readonly Citation[],
  repoRoot: string,
): Promise<MechanicalResult[]> {
  const lineCounts = new Map<string, number | null>();

  async function lines(file: string): Promise<number | null> {
    const cached = lineCounts.get(file);
    if (cached !== undefined) return cached;
    let count: number | null;
    try {
      count = (await readFile(join(repoRoot, file), 'utf8')).split('\n').length;
    } catch {
      count = null;
    }
    lineCounts.set(file, count);
    return count;
  }

  const out: MechanicalResult[] = [];
  for (const citation of work) {
    const [file, lineNo] = citation.ref.split(':');
    const total = await lines(file);
    if (total === null) {
      out.push({ citation, resolves: false, reason: `no such file: ${file}` });
    } else if (Number(lineNo) > total) {
      out.push({
        citation,
        resolves: false,
        reason: `line ${lineNo} beyond end of file (${total} lines)`,
      });
    } else {
      out.push({ citation, resolves: true });
    }
  }
  return out;
}
