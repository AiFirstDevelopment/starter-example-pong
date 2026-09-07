# Review 003 — spec-fidelity

- **Lens:** spec-fidelity
- **Verdict:** findings
- **Diff range:** d853c07...HEAD

## Findings

### F1 — major — `worker/table.ts:156`

**Claim:** PLAN DEFECT 2 is real and must be escalated: a waiting table can now be evicted mid-game, so the score is lost — and two docstrings in the same file still promise the opposite.

**What:** The constructor does `this.game = createState(Date.now() | 0)` and nothing is persisted. Before this change a table with one player waiting held a pending `setTimeout` (the silence check), so it stayed resident and kept the game. That timer is now an alarm, and `seat()` cancels the idle timer as soon as a first socket sits down, so a table with exactly one seated socket has no pending timer at all and is evictable.

**Failure scenario:** Two players play to 7-4. One closes their tab. `vacate` stops the loop, `seated().length === 1`, so no idle timer is started and only the alarm remains — the object is evictable and the remaining socket is hibernatable, so the runtime evicts it. The friend then opens the link. `env.TABLE.get(...).fetch()` constructs a fresh `Table`, `this.game` is a new 0-0 state, and `seat()` reaches `seatedNow === 2` and calls `startGame` on it. Both browsers see 0-0 instead of 7-4. Meanwhile `worker/table.ts:339` still states "Only the idle timeout discards a game" and `:320` still states a game in progress "is picked up where it was left, score and all" — both now false — and `multi-player`'s shipped S4 decision that a disconnect keeps the game no longer holds, which is what AC10 ("Everything else already shipped still holds") asserts. No test covers this window, so the suite stays green.

**Suggested direction:** Judge decision, as the builder asked: either accept the loss and correct the `seat`/`vacate` docstrings so the file stops promising resumption, or persist the game (a `storage.put` per transition plus a `blockConcurrencyWhile` read in the constructor) under its own acceptance criterion. Do not leave the two docstrings contradicting the module docstring at :30-33.

### F2 — minor — `worker/tests/liveness.test.ts:106`

**Claim:** AC10's "no test weakened" is violated: `worker/tests/liveness.test.ts` "does not read a beat as a request for another game" is now vacuous.

**What:** The test's `beat()` helper sends `JSON.stringify({ kind: 'alive' })`, which is byte-identical to `HEARTBEAT_FRAME`. The runtime auto-response now intercepts it, so `Table.webSocketMessage` never runs and the assertion holds regardless of what the object would have done. The Build notes disclose this as "passes for a second reason" and assert "The object still handles a literal `alive` message" — but nothing tests that any more.

**Failure scenario:** I deleted the `if (message.kind === 'alive') { return; }` branch from `worker/table.ts:230-232` in a scratchpad copy and ran `npx vitest run --project worker`: 19/19 still pass. With that branch gone, any client whose beat frame does not match `HEARTBEAT_FRAME` byte-for-byte (a differently-serialised `{"kind": "alive"}` from an older cached bundle, or a hand-rolled client) falls through to `rematch()`, which calls `startGame` and broadcasts — taking the winner line down and resetting the score to 0-0 at most one beat after a game ends. The regression the deleted test was written to catch is now undetectable.

**Suggested direction:** Add a case that drives a literal non-matching alive frame (e.g. `'{"kind": "alive"}'` with a space) into `webSocketMessage` and asserts nothing is broadcast, so the branch keeps its guard.

### F3 — minor — `src/net/protocol.ts:131`

**Claim:** Documentation of the deleted typed-id field survives in shipped source, by the change's own stated standard for the README.

**What:** `generateTableId`'s docstring justifies the word corpus as "something a player can read down a phone line into the field beside the button that minted it, which is what keeps the two ways in to a table complementary — an id of random characters would have made that field vestigial". That field, that button pairing and "the two ways in" were all deleted by S3. `:196` (`normaliseTableId`) likewise says "a table id is typed by hand and agreed out loud". `index.html:34` describes the invite block as sitting "beside the line above that already names it" — the status line no longer names the table, which is the whole of PLAN DEFECT 1's resolution.

**Failure scenario:** A reader of `src/net/protocol.ts` looking for why the corpus must stay curated is told the reason is a text input that no longer exists, and is left believing the interface still offers two ways in to a table. The Build notes assert "The README was rewritten where it described the typed-id path… documentation that describes a deleted feature is a defect of the same change" — the README was updated (it now says "a link built of them survives being read out, retyped or mangled"), these three were not, so the deviation as stated does not hold in full.

**Suggested direction:** Restate the corpus rationale in the README's terms (a link that survives being read out and retyped), drop "typed by hand" from `normaliseTableId`, and fix the `index.html` invite comment.

### F4 — nit — `docs/work/two-buttons-and-hibernation/plan.md:387`

**Claim:** The Build notes' Verification baselines are wrong for both suites.

**What:** "146 across the two vitest projects (`unit` and `worker`), up from 127 — one typed-id assertion rewritten, and nineteen cases added" and "79 Playwright tests … up from 74".

**Failure scenario:** Running `npx vitest run` on a clean checkout of d853c07 gives 136 tests in 15 files, not 127; HEAD gives 146, so ten cases were added, not nineteen. `npx playwright test --list` gives 77 at d853c07 and 79 at HEAD, not 74 and 79. The stated deltas (three e2e tests removed, five added) are consistent with 77→79, so only the baselines are wrong — but a reader reconciling "+19 unit cases" against a +10 net change would reasonably conclude nine cases were silently deleted. (I diffed the full unit test-title list between base and HEAD: nothing was lost.)

**Suggested direction:** Correct the two baseline figures to 136 and 77.

## Notes

Verified independently: C2/C3/C4/C5 all hold against d853c07 (server.accept() at :102, unguarded inputs.set at :143, setTimeout liveness at :335, no loop teardown). AC9 pins match the installed package (1202/355). Both typechecks pass; `npm run test:unit` is 146/146 green. Mutation-checked in a scratchpad copy (working tree untouched): removing the setInput guard, dropping the seat tag, removing setWebSocketAutoResponse, and ignoring the attachment each redden a test, as the Build notes claim. A full diff of unit test titles between base and HEAD shows no test case lost. PLAN DEFECT 1's analysis holds up and its resolution looks correct — the e2e/unit copy changes preserve every assertion and its strength. AC3's "no new test" justification also holds: invite.spec.ts "AC8" does assert both opposite seating and an agreed score.
