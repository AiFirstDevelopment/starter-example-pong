/**
 * A second opinion that is actually second.
 *
 * It gets a fresh context and the same raw materials the auditor had — never
 * the auditor's reasoning. A verifier that reads the argument is grading an
 * argument; one that reads the evidence is checking a fact.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { Tool } from '@anthropic-ai/sdk/resources/messages';
import { runAgent, type Spend } from './agent';
import { SKEPTIC, taskFor } from './prompts';
import type { Citation, Confidence, Refutation } from './types';

const REFUTE: Tool = {
  name: 'refute',
  description: 'Report whether the claim was refuted. Call exactly once, at the end.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      refuted: {
        type: 'boolean',
        description: 'True if the test does not prove every clause of the claim.',
      },
      why: { type: 'string', description: 'One or two sentences.' },
    },
    required: ['refuted', 'why'],
    additionalProperties: false,
  },
};

export async function skeptic(
  citation: Citation,
  repoRoot: string,
  spend: Spend,
  client: Anthropic,
  effort: 'medium' | 'high' = 'high',
): Promise<Refutation> {
  return (await runAgent({
    system: SKEPTIC,
    finish: REFUTE,
    task: taskFor(citation.claim, citation.ref),
    repoRoot,
    spend,
    client,
    effort,
  })) as Refutation;
}

/**
 * Turns two independent votes into a confidence.
 *
 * `split` is deliberately not collapsed into a majority. Two careful readers
 * disagreeing about whether a test proves a claim usually means the claim reads
 * two ways — which is the finding, not noise to be averaged away.
 */
export function weigh(votes: Refutation[]): Confidence {
  const refuted = votes.filter((v) => v.refuted).length;
  if (refuted === 0) return 'confirmed';
  if (refuted === votes.length) return 'overturned';
  return 'split';
}
