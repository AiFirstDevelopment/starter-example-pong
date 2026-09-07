# Review 006 — test-quality

- **Lens:** test-quality
- **Verdict:** findings
- **Diff range:** d853c07...HEAD (plus uncommitted working-tree changes)

## Findings

### F1 — major — `worker/tests/liveness.test.ts:143`

**Claim:** The test that guarded the `markAlive` seat check no longer fails when that guard is deleted — the beat it sends is now swallowed by the auto-response and never reaches the object.

**What:** `beat()` at line 68 sends `JSON.stringify({ kind: 'alive' })`, which is byte-identical to the new `HEARTBEAT_FRAME`. `FakeState.deliver` (worker/tests/support/workers.ts:245) now answers that frame itself and returns without calling `Table.webSocketMessage`. So `beat(left)` at line 134 is a no-op as far as the object is concerned, and the assertion at line 143 passes whether or not `markAlive` checks the seat.

**Failure scenario:** Verified by mutation in a scratchpad copy. Replace `worker/table.ts:501-506` body with `this.heardMs.set(slot, Date.now())` (no `socketAt(slot) !== socket` guard) and run `npx vitest run`: 146/146 pass on HEAD. The identical mutation applied at `d853c07` reddens this very test (`expected [] to deeply equal [ '4408:no sign of life' ]`). The behaviour at risk is the one the test's own comment names: an orphaned socket beating for a seat somebody else now holds could hold a table open indefinitely for a browser that has gone, and nothing in either suite would notice.

**Suggested direction:** Drive the orphaned socket with a frame the auto-response does not match — an `{kind:'input'}` message also runs `markAlive` — and assert the new occupant's deadline was not pushed back. `worker/tests/input.test.ts` already builds exactly this arrangement (`gone.peer.fail()` then `pressUp(gone)`); it needs one more assertion that `seated` is still hung up on at its own deadline.

### F2 — minor — `worker/tests/liveness.test.ts:117`

**Claim:** `webSocketMessage`'s `alive` branch has lost all coverage: deleting it leaves the whole suite green.

**What:** 'does not read a beat as a request for another game' asserted that an `alive` message does not fall through to `rematch`. Same cause as F1 — the frame is now auto-answered and `Table.webSocketMessage` is never invoked — so the test passes regardless of what the object would do with an `alive` message. The build notes acknowledge this test 'now passes for a second reason' but add no replacement, leaving `worker/table.ts:230-232` untested.

**Failure scenario:** Verified by mutation. Delete the `if (message.kind === 'alive') { return; }` block from `worker/table.ts:230`: 146/146 pass on HEAD. The same deletion at `d853c07` reddens two tests. With the branch gone, any client whose beat does not match `HEARTBEAT_FRAME` byte for byte — an older bundle, a differently-serialised frame — has each beat treated as a rematch request, taking the winner line down and resetting a finished game to 0-0 roughly one second after it ends.

**Suggested direction:** Add a case that sends a literal `alive` message the auto-response pair does not match (e.g. drive `table.webSocketMessage(socket, HEARTBEAT_FRAME)` directly, or send a frame with different key order) and assert no extra `snapshot` is broadcast.

### F3 — major — `src/net/table.ts:128`

**Claim:** Nothing asserts that the client's heartbeat frame matches the server's auto-response request, so the change that would silently void AC6 is untested.

**What:** AC6's saving depends entirely on the browser's beat matching `HEARTBEAT_FRAME` byte for byte — the plan's deviation notes say so explicitly. `worker/tests/hibernation.test.ts` asserts the pair's request equals `HEARTBEAT_FRAME` (line 114) and beats with `HEARTBEAT_FRAME` (line 85), so both sides of the test use the same constant and the test can never observe client/server divergence. There is no unit test for `src/net/table.ts` at all, and the behavioural suite cannot see it because a non-matching beat still reaches the object, still runs `markAlive`, and still keeps the seat.

**Failure scenario:** Verified by mutation. Change `src/net/table.ts:128` to `socket.send(JSON.stringify({ kind: 'alive', v: 1 }))`: 146/146 unit tests pass. In production every waiting table is then woken once a second per socket — the object is resident exactly as before — while AC6's hibernation tests stay green because they never involve the client. The acceptance criterion the whole work item exists for is silently unmet with a green suite.

**Suggested direction:** Pin the client's frame: a unit test over `joinTable` asserting the string it sends on the heartbeat timer is exactly `HEARTBEAT_FRAME`, or extend the e2e socket shim's tally to record `send()` payloads and assert one equals the constant.

### F4 — nit — `docs/work/two-buttons-and-hibernation/plan.md:386`

**Claim:** The build notes' Verification section states unit-test counts that do not match the reviewed range.

**What:** '146 across the two vitest projects (unit and worker), up from 127 … nineteen cases added' and '79 Playwright tests … up from 74'. Measured against the reviewed base `d853c07`: `npx vitest run` reports 136 (not 127), so 10 cases were added (not 19); `npx playwright test --list` reports 77 (not 74). The HEAD figures, 146 and 79, are correct.

**Failure scenario:** A reviewer reading 'nineteen cases added' calibrates trust in this change's coverage against roughly double the number of new tests that exist, at the same time as F1 and F2 show two pre-existing regression guards were silently emptied. The added cases are 6 in hibernation.test.ts, 2 in input.test.ts, 1 in words.test.ts and 1 in status.test.ts.

**Suggested direction:** Re-measure both baselines against `d853c07` and correct the two numbers, or say which commit the 127/74 figures were taken against.

## Notes

Mutation checks were run against copies of `d853c07` and `HEAD` extracted with `git archive` into the session scratchpad; the working tree under review was not modified (`git status` unchanged apart from the pre-existing `state.json` edit). I could not run the Playwright suite here (it needs `wrangler dev` plus browser downloads), so F3's claim that the behavioural suite is also blind is reasoned from the code path rather than executed: a non-matching beat still reaches `Table.webSocketMessage`, still runs `markAlive`, and still keeps the seat, so `liveness.spec.ts` AC2 would stay green. Two mutations I chose not to report because the surviving guards look redundant rather than uncovered: `socketAt`'s `readyState !== READY_STATE_OPEN` filter and `stillTheirs`' `holder === socket` clause both survive deletion, but the `departed` set already covers every path a test can reach, and the equivalent guard was equally uncovered at the base commit.
