/**
 * The vocabulary the whole tool is written in.
 *
 * One unit of work is a `Citation`: a claim a verdict makes, and the test it
 * offers as proof. Everything downstream — the agent, the skeptics, the eval —
 * decides one thing about one of these.
 */

/** A claim from a verdict, and the citation offered for it. */
export interface Citation {
  /** The work item the verdict belongs to, e.g. `single-player-pong`. */
  slug: string;
  /** `AC1`, `F3` — which row of the verdict this came from. */
  criterion: string;
  /** The evidence cell, verbatim. This is the claim being audited. */
  claim: string;
  /** `tests/e2e/court.spec.ts:20`. */
  ref: string;
}

/**
 * What one audit concludes.
 *
 * `overstated` is the interesting one and the reason the tool exists: the test
 * asserts something real, but weaker than the claim. A mechanical check cannot
 * produce this verdict, because nothing about the path or the line number is
 * wrong.
 */
export type Verdict =
  | 'supported'
  | 'overstated'
  | 'unsupported'
  | 'unresolvable';

export interface Audit {
  verdict: Verdict;
  why: string;
  /** What the test actually asserts, when that is weaker than the claim. */
  provenByTest?: string;
}

/** One skeptic's attempt to refute a `supported` audit. */
export interface Refutation {
  refuted: boolean;
  why: string;
}

/**
 * How much the pipeline believes an audit after verification.
 *
 * `split` is deliberately not collapsed into a majority vote: two independent
 * readers disagreeing about whether a test proves a claim usually means the
 * claim is ambiguous, which is itself the finding.
 */
export type Confidence = 'confirmed' | 'overturned' | 'split' | 'problem';

/**
 * The result of putting one citation through the pipeline.
 *
 * `ok: false` means the citation was NOT audited — rate-limited, timed out, or
 * crashed. It is never a success and never silently dropped; see `report.ts`.
 */
export type Result =
  | (Citation & { ok: true; audit: Audit; confidence: Confidence })
  | (Citation & { ok: false; error: string });
