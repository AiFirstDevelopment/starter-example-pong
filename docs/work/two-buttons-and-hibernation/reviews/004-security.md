# Review 004 — security

- **Lens:** security
- **Verdict:** findings
- **Diff range:** d853c07...HEAD

## Findings

### F1 — major — `worker/table.ts:143`

**Claim:** The seat-authorization check depends on `departed`, an in-memory WeakSet that does not survive the eviction hibernation now makes routine, so after a revival a socket whose seat was freed regains control of that paddle and the rightful occupant loses it.

**What:** `departed` is the only thing that stops `socketAt(slot)` from returning a socket that already gave the seat up (an errored socket stays listed and open — the harness at `worker/tests/support/workers.ts:26-29` records this as measured runtime behaviour, and `setInput`'s own docstring at worker/table.ts:391 relies on it). Held in instance memory, it is empty on every revived object, so every seat check — `setInput`, `markAlive`, `rematch`, `stillTheirs`, `tell`/`broadcast` — resolves to the stale socket instead of the current occupant.

**Failure scenario:** Reproduced against the repository's own worker harness, in an isolated copy of the tree. A sits on `left`; its connection errors (`webSocketError`, no close), so `vacate` frees the seat and adds A to `departed`, while the runtime goes on listing A as open. B opens the link and is given `left`. The table now has one player waiting, which is exactly the table this change makes evictable; the object is evicted and brought back (`runtimeOwns(new Table(sameState, env))`). C opens the link and is given `right`, so the loop runs. B then presses up for a 500 ms rally: the left paddle stays at 200 (centred) and B receives no snapshot at all after the eviction — its message list is still the three frames from seating. A, the socket that no longer holds the seat, then presses up and the left paddle moves 200 -> 0. A stranger's socket is steering the occupant's paddle and the occupant is silently frozen and blind — the exact violation AC8 says must not happen. The same lost `departed` also makes `stillTheirs` accept A's later `webSocketClose`, letting the stale socket free B's seat and tell C the opponent has gone.

**Suggested direction:** Record the departure somewhere that survives eviction rather than in instance memory — e.g. overwrite the socket's attachment with a `vacatedMs`/`vacated: true` marker in `vacate` and have `socketAt` skip any socket whose attachment says it has given the seat up, keeping `departed` only as a fast path. A worker test that evicts the object between the `fail()` and the input (the `input.test.ts` AC8 case plus a `runtimeOwns(evicted())`) would pin it.

## Notes

Door checks (`worker/origins.ts`, `worker/limit.ts`) are untouched by this range and still run before `env.TABLE.get(...)`. `parseClientMessage` remains string-only and shape-checked, so the new `webSocketMessage(socket, raw: string | ArrayBuffer)` surface drops binary frames. The `serializeAttachment`/`deserializeAttachment` pair carries only server-written data and is type-guarded in `seatedMs`, so it is not an untrusted-deserialization surface. `tableUrl` still encodes the id; no `innerHTML`/`insertAdjacentHTML`/`eval` sinks anywhere in `src/` or `index.html`; the new `recoverAction` label is set via `textContent`. No secrets, no new logging, no error responses that echo request data, and no dependency changes — `tests/unit/words.test.ts` adds a corpus-length pin that makes an unscreened `unique-names-generator` bump fail loudly, which strengthens supply-chain posture. Evidence for F1 was produced in a `git archive` copy of HEAD under the scratchpad; the working tree was not modified (verified with `git status --porcelain`, which shows only the pre-existing `state.json` change).
