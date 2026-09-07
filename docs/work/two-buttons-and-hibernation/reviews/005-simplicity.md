# Review 005 — simplicity

- **Lens:** simplicity
- **Verdict:** findings
- **Diff range:** d853c07...HEAD (plus uncommitted working-tree changes)

## Findings

### F1 — minor — `src/style.css:185`

**Claim:** CSS for the deleted table-id input and its label is left behind; no element in the app can match either selector.

**What:** `index.html` lost `<input id="table-id">` and `<label class="choose__label">` in this change, but `src/style.css` still carries `.choose input { ... }` (lines 185-193), the media-query override `.choose input { ... }` (lines 283-286), and `.choose__label` as a member of the grouped selectors at lines 179-180 and 288-289. Only `.choose__or` in those groups is still live.

**Failure scenario:** Grep the built tree: there is no `<input>` element anywhere in `index.html` or `src/` (the new `choose.spec.ts` asserts `page.locator('input')` has count 0), and `choose__label` appears nowhere outside `style.css` itself. So the four selectors match nothing at runtime. The concrete cost is on the next reader: someone laying out the chooser sees a styled text field and a muted label in the stylesheet, and either preserves rules for a control that no longer exists or spends the time proving they are dead — which is exactly the confusion that had `FakeSocket.accept()` correctly deleted one file over.

**Suggested direction:** Delete the two `.choose input` blocks and drop `.choose__label` from both grouped selectors, leaving `.choose__or` alone.

### F2 — minor — `worker/tests/support/workers.ts:66`

**Claim:** FakeSocket's event-listener machinery is dead once the table moved off addEventListener, but was kept.

**What:** `worker/table.ts` no longer registers `message`/`close`/`error` listeners on sockets — the runtime calls `webSocketMessage`/`webSocketClose`/`webSocketError` instead — and no test calls `FakeSocket.addEventListener` either. The `listeners` map (line 64), `addEventListener` (66-70), `emit` (143-147) and the two `emit(...)` call sites (126, 135) are therefore unreachable.

**Failure scenario:** `worker/tests/support/workers.ts` is imported only by `liveness.test.ts`, `input.test.ts`, `rematch.test.ts` and `hibernation.test.ts`; grepping `addEventListener` across `worker/` returns only the definition itself. So `this.emit('message', ...)` in `receive` and `this.emit('close', ...)` in `hangUp` iterate an always-empty map on every frame and every close. The change already deleted `FakeSocket.accept()` for precisely this reason (it says so in the file's docstring), so leaving the listener half is inconsistent: a future test author reads `addEventListener` as a supported way to observe a fake socket, writes a test against it, and gets a listener that is registered and never called — a silently-passing test rather than a compile error.

**Suggested direction:** Remove `listeners`, `addEventListener`, `emit` and the two `emit(...)` calls; `receive` keeps only the `heard.push(data)` on the un-accepted end, and `hangUp` keeps only the `closes.push` and the `ended(...)` call.

### F3 — nit — `worker/tests/hibernation.test.ts:73`

**Claim:** hibernation.test.ts hand-writes a structural type that duplicates the already-exported FakeState class, defeating the compiler.

**What:** `state()` (lines 72-81) declares a five-member structural type — `getWebSockets`, `getTags`, `getWebSocketAutoResponse`, `getWebSocketAutoResponseTimestamp`, `storage.getAlarm` — and casts `runtime.state` to it with `as unknown as`. `FakeState` is already an exported class in `./support/workers` with exactly those members.

**Failure scenario:** Rename `FakeState.storage.getAlarm` to `readAlarm`, or change `getWebSockets` to return `WebSocket[]`: `hibernation.test.ts` still compiles, because the double cast erases the mismatch, and the test fails at runtime with `state(...).storage.getAlarm is not a function` at line 140 rather than at the type-check step. The duplicated declaration also has to be edited every time the fake grows a member a test needs.

**Suggested direction:** Have `installWorkersRuntime` expose the `FakeState` alongside the `DurableObjectState`-typed handle (or import `FakeState` and type the local as `FakeState`), and delete the hand-written type and its casts.

### F4 — nit — `tests/e2e/recover.spec.ts:95`

**Claim:** recover.spec.ts re-implements joinTable inline, in a file that already imports and uses joinTable three times.

**What:** Lines 95-97 do `prepareTablePage(browser, { blockSockets: true })`, then `freshTableId('cut-off')`, then `enterAt(stranded, `/?table=${encodeURIComponent(table)}`)`. `enterTable` in `tests/e2e/support/table.ts:391` is literally `enterAt(seat, `/?table=${encodeURIComponent(tableId)}`)`, and `joinTable` (line 396) is `prepareTablePage` followed by `enterTable`.

**Failure scenario:** The `table` local on line 96 is used nowhere except the template on line 97, so the three lines are exactly `const stranded = await joinTable(browser, freshTableId('cut-off'), { blockSockets: true });` — the helper the same file already calls on lines 39, 40 and 44. If the URL shape a page is entered at ever changes (say a second query parameter is needed), `enterTable` and `joinTable` are updated and this one call site is silently left on the old shape, entering at a URL no other test uses.

**Suggested direction:** Replace lines 95-97 with the existing `joinTable(browser, freshTableId('cut-off'), { blockSockets: true })`.

## Notes

Reviewed the client (index.html, src/main.ts, src/status.ts, src/style.css, src/net/*), the Durable Object (worker/table.ts), the worker test harness and all new/changed tests. The hibernation rework itself reads tightly: I checked and cleared several things that look like candidates but are load-bearing — `heardMs` (an actively playing client suppresses its beat, so it has no auto-response timestamp and would be hung up on without the map), the `departed` WeakSet (an errored socket stays listed with readyState open, so the readyState check alone is not enough), `stopTableFrames` (the `started` latch cannot serve, because `startSharedGame` sets it true again and a second frame loop would survive), and the `alive` branch in `webSocketMessage` (without it a non-matching beat falls through to `rematch`). The findings below are all leftovers of deletions this change made elsewhere.
