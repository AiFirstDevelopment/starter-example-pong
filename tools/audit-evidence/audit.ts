/**
 * One citation in, one verdict out. This is the whole of chapter 1.
 */
import type Anthropic from '@anthropic-ai/sdk';
import type { Tool } from '@anthropic-ai/sdk/resources/messages';
import { runAgent, type Spend } from './agent';
import { AUDITOR, taskFor } from './prompts';
import type { Audit, Citation, Verdict } from './types';

/**
 * The answer comes back through a tool rather than through prose.
 *
 * `strict` makes the schema a guarantee rather than guidance, which matters
 * here more than anywhere else: `verdict` is an enum the rest of the pipeline
 * branches on, and a plausible-sounding "mostly supported" would be an
 * genuinely annoying thing to debug two stages downstream.
 */
const REPORT: Tool = {
  name: 'report',
  description: 'Report the audit result. Call exactly once, at the end.',
  strict: true,
  input_schema: {
    type: 'object',
    properties: {
      verdict: {
        type: 'string',
        enum: ['supported', 'overstated', 'unsupported', 'unresolvable'],
      },
      why: { type: 'string', description: 'One or two sentences.' },
      provenByTest: {
        type: 'string',
        description: 'What the test actually asserts, if weaker than the claim.',
      },
    },
    required: ['verdict', 'why', 'provenByTest'],
    additionalProperties: false,
  },
};

export async function auditCitation(
  citation: Citation,
  repoRoot: string,
  spend: Spend,
  client: Anthropic,
): Promise<Audit> {
  const out = (await runAgent({
    system: AUDITOR,
    finish: REPORT,
    task: taskFor(citation.claim, citation.ref),
    repoRoot,
    spend,
    client,
  })) as { verdict: Verdict; why: string; provenByTest?: string };

  return {
    verdict: out.verdict,
    why: out.why,
    provenByTest: out.provenByTest || undefined,
  };
}
