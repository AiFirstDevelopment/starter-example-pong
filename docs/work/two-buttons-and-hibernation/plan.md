# Plan: Two buttons, and a table that costs nothing while it waits

- **Slug:** two-buttons-and-hibernation
- **Branch:** feature/two-buttons-and-hibernation
- **Status:** built

## Intent

Five things, four of them recorded follow-ups and one a change of mind about the
interface.

**The interface asks a question nobody should have to answer.** In the user's
words: *"the UX is too confusing, let's just have single player and share a link
… there must be some sort of a table ID or something created behind the scenes,
but the users shouldn't see that. It's too confusing, that's abandoned, the idea
that people can type in table ID."* So the typed field goes, along with its
label, its Join button and its handler. Two buttons remain. An id still exists —
a link needs one — but it is never presented as a thing a player deals with.

**A table nobody is playing at is still billed.** The inactivity timeout
reclaims the *abandoned* table; a client that answers the heartbeat holds a
resident, duration-billed Durable Object for as long as it likes. WebSocket
hibernation is the platform's answer and was the judge's recommendation when
this was escalated.

**A stale socket can steer a stranger's paddle.** `worker/table.ts:143` sets a
seat's input without the guard `markAlive` and `rematch` both have, so a socket
whose seat was freed by an error can drive whoever takes it next.

**A dependency bump would admit new words unscreened.** Nothing in the suite
looks at words the package adds; the blocklist only names words already known.

**And a refused player has nowhere to go.** With nothing left to retype, the only
recovery from a full table is starting your own.

## Acceptance criteria

- [ ] AC1: The chooser offers exactly two controls — play alone, or start a game
      to share. No field accepts a table id, and no id is displayed as a value in
      its own right anywhere in the interface.
- [ ] AC2: A player who starts a shareable game sees the joining URL and a
      control that shares or copies it, and is told they are waiting for someone.
      The URL is selectable text, so a player whose browser offers neither
      sharing nor clipboard can still copy it by hand.
- [ ] AC3: Opening that URL in a second browser joins that game: the two are
      seated opposite each other and see the same score.
- [ ] AC4: When a third browser opens a link to a game that already has two
      players, it is told the game is full and offered a control that starts a
      new one — and using it starts a game the player can share.
- [ ] AC5: A player whose connection is lost is likewise offered a way back to
      the chooser, rather than being left on a dead screen that only a reload
      escapes.
- [ ] AC6: A table with one player waiting does not hold the Durable Object
      resident. Asserted through the hibernation API rather than by timing: the
      socket is accepted with `state.acceptWebSocket`, heartbeats are answered by
      `setWebSocketAutoResponse` without the object's message handler running,
      and the object still knows when each socket was last heard from.
- [ ] AC7: Liveness still works across hibernation. A socket that stops
      answering is closed and its seat freed within the timeout, and a player who
      parks their paddle and keeps answering is never disconnected — the
      guarantee `table-server-limits` AC1 and AC2 established, now holding when
      the object has been evicted in between.
- [ ] AC8: A socket that no longer holds a seat cannot set that seat's input. A
      message from it after the seat is taken over leaves the new occupant's
      paddle where it was.
- [ ] AC9: If the word package's corpora change size, a test fails. The current
      lengths are pinned, so a dependency bump has to be looked at by a person
      rather than silently admitting unscreened words.
- [ ] AC10: Everything else already shipped still holds. The full existing suite
      passes with no test weakened, apart from the tests of the typed-id path
      that AC1 deletes, and the shipped word list is unchanged.

## Non-goals

- **Matchmaking**, lobbies, or any way to find a stranger's game. A link is
  still the only way in.
- **Reserving or remembering ids.** The generated id remains a rendezvous, not an
  account.
- **Reconnecting to a game in progress.** A dropped player still frees the seat;
  AC5 gives them a way back to the chooser, not back to the game.
- **Changing the generated id's shape or its word list.** `vet-the-word-list`
  settled that, and the id is still the visible middle of every shared link.
- Making a *playing* table hibernate. Two seated players are simulating at 120 Hz
  and the object must be resident to do it; the saving AC6 buys is for the table
  that is waiting, which is the one an idler holds open.

## Open questions

None. Two settled by the user when this was scoped, and two decided here:

- **The waiting screen shows the link and a share control, not the id.**
- **A full table tells the player so and offers to start their own.**
- **Sayable ids stay.** They are no longer typed, but they are the middle of
  every URL a player sends, so the vetting still earns its keep.
- **Hibernation is scoped to the waiting table.** See *Non-goals*.

## Approach

### Two buttons

`index.html` loses the `#table-id` input, its label and `#play-table`;
`src/main.ts` loses the submit handler. `sessionStatusText` loses the clause
about joining by id. The tests of that path go with it, which is the one place
AC10 permits the suite to shrink.

`#create-table` becomes the second of two buttons and is renamed for what it
does now that it is not one option among three.

### Hibernation

The table stops calling `server.accept()` and calls
`state.acceptWebSocket(server)` instead, moving its socket handling from
`addEventListener` onto the `webSocketMessage`, `webSocketClose` and
`webSocketError` methods the runtime calls. Seat state has to survive eviction,
so the slot each socket holds is carried as a `tag` on `acceptWebSocket` and read
back from `state.getWebSockets()` rather than kept in a field.

`setWebSocketAutoResponse(new WebSocketRequestResponsePair(...))` answers the
heartbeat in the runtime, so a waiting table is not woken once a second — which
is what makes hibernating worth doing at all. `getWebSocketAutoResponseTimestamp`
then tells an alarm when each socket was last heard from, and the alarm replaces
the `setTimeout` that cannot survive eviction.

**Measured before planning** (C1): all of this works under `wrangler dev` — a
`ping` came back `pong` without the message handler running, and a subsequent
real message woke the object with `getWebSockets()` and the auto-response
timestamp both intact.

```mermaid
stateDiagram-v2
  [*] --> Waiting: first socket, accepted for hibernation
  Waiting --> Waiting: heartbeat auto-answered,<br/>object stays evicted
  Waiting --> Playing: second socket, loop starts,<br/>object resident by necessity
  Playing --> Waiting: a seat empties, loop stops,<br/>object may be evicted again
  Waiting --> [*]: alarm finds a socket silent<br/>past the timeout, or the last one closes
```

### The three small ones

`worker/table.ts:143` gains the seat guard its siblings have. `words.test.ts`
gains the corpus-length pin. The client gains a way back to the chooser from
`refused` and `lost`, which needs a genuine teardown — stop the frame loop,
close the socket, clear `started` — because an unhidden form over a running loop
would be a control that does nothing.

**Claims** — C1 was measured; the rest are read off the repository.

- [x] C1: The hibernation API works under this project's `wrangler dev`.
      **Measured** with a throwaway Worker: `acceptWebSocket`,
      `setWebSocketAutoResponse`, `getWebSockets` and
      `getWebSocketAutoResponseTimestamp` all behaved, and the auto-response did
      not run `webSocketMessage`.
- [x] C2: `worker/table.ts` currently calls `server.accept()` at line 102 and
      keeps its sockets in fields, so seat state does not survive eviction and
      must move onto tags.
- [x] C3: `this.inputs.set(slot, message.input)` at `worker/table.ts:143` has no
      `this.seats.get(slot) !== socket` guard, while `markAlive` and `rematch`
      both do.
- [x] C4: The liveness timeout is a `setTimeout`, which does not survive
      hibernation and has to become an alarm.
- [x] C5: `startTable` sets `started` and the frame loop never stops, so
      returning to the chooser needs a teardown rather than unhiding a form.

## Steps

- [x] S1: Pin the corpus lengths (AC9). Smallest, independent of everything else.
- [x] S2: Add the seat guard to the input path, with a test through the existing
      worker-side harness that fails without it (AC8).
- [x] S3: Delete the typed-id path from the markup, the client and the status
      line, and remove its tests (AC1).
- [x] S4: Rework the waiting screen to AC2, and add the way back from `refused`
      and `lost` (AC4, AC5), including the teardown C5 describes.
- [x] S5: Move the table onto the hibernation API — `acceptWebSocket`, tags for
      seats, the three handler methods (AC6).
- [x] S6: Move the heartbeat onto `setWebSocketAutoResponse` and the liveness
      timeout onto an alarm (AC6, AC7).
- [x] S7: Behavioural tests for AC3, AC4, AC5 and AC7.
- [x] S8: Full suite, both projects, and again in the CI Linux image.

## Test strategy

- **AC6** is asserted through the API rather than by timing, because "the object
  was evicted" is not observable from outside and a timing test would measure the
  local runtime's eviction policy rather than this code. The observable claims
  are that a heartbeat does not run the message handler — counted in the Worker —
  and that the seat survives a message arriving after one.
- **AC7** is the guarantee most at risk from this change: `table-server-limits`
  proved liveness with a `setTimeout` that hibernation removes. Its two existing
  tests must pass unchanged, which is the point — they were written against
  behaviour, not mechanism.
- **AC8** goes through the worker-side vitest project, driving a stale socket
  the way `rematch.test.ts` already does. Verify by deleting the guard.
- **AC9** is a unit test over the package's corpora, and it is meant to fail on a
  dependency bump. Say so in the failure message, or the next person to see it
  red will assume it is flaky and pin it away.
- **AC1, AC2, AC3, AC4, AC5** are behavioural, two and three contexts against a
  real `wrangler dev`.
- **AC10** — the existing suite, minus the typed-path tests S3 deletes, which is
  the only shrinkage permitted.

**Run it on Linux**, as every work item since `mobile-touch-controls` has.

## Build notes

### PLAN DEFECT 1 — AC1 and the *Test strategy* disagree about the status lines

**What was wrong.** AC1 says "no id is displayed as a value in its own right
anywhere in the interface", and the Intent quotes the user: *"the users shouldn't
see that"*. Five of the six lines `tableStatusText` can produce named the table
id — `Waiting for another player at table mute-harrier-553.`, `Table
mute-harrier-553 is in use…`, and so on. So AC1 cannot be met without changing
that copy.

But the *Approach* only says "`sessionStatusText` loses the clause about joining
by id" — the chooser line — and the *Test strategy* says of AC7 that
`table-server-limits`' "two existing tests must pass unchanged, which is the
point". Those two tests assert lines that contain the id. The plan asks for both
and cannot have both.

**What I did.** Met AC1: the id is gone from every line the player is shown. It
survives where the plan says it must — in the session, and in the middle of the
link the waiting player is given — but nothing prints it on its own. The affected
tests keep every assertion they had, with the expected string updated:

- `tests/e2e/liveness.spec.ts` (AC1, AC2 of `table-server-limits`), `table.spec.ts`,
  `rematch.spec.ts`, `broadcast.spec.ts`, `invite.spec.ts` — the *copy* changed,
  never the behaviour asserted or the strength of the assertion.
- `tests/unit/status.test.ts` — same, plus one added case that asserts no
  connection state puts the id in the line, so a line added later that names the
  table fails there rather than shipping.

**What I think should happen.** Reviewers should read the copy change as required
by AC1 rather than as the *Test strategy*'s "unchanged" being broken. If the
judge disagrees and wants the id kept in the lines, AC1's second sentence has to
be narrowed to the chooser, which is a change to the requirements and so the
user's to make.

### PLAN DEFECT 2 — an evicted table forgets the game it was holding

**What was wrong.** The plan reasons carefully about what has to survive an
eviction — the seat, the deadline, when a socket was last heard from — and never
mentions `this.game`, which does not survive one either. The object keeps nothing
in storage, so a revived table is at 0-0.

Today that costs nothing, because the only thing keeping a waiting table resident
was the very timer this work item removes. After it, the reachable loss is:
two people play to 7-4, one leaves, the other waits, the object is evicted while
they wait, and the friend who takes the free paddle starts from 0-0 rather than
from 7-4. `worker/table.ts` promises the opposite three lines from the change —
"a game already in progress … is picked up where it was left, score and all".

**What I did.** Built it as planned, and did not add storage. Persisting the game
is a design change the plan did not ask for and the user has not seen: it would
put the table's state in SQLite, need `blockConcurrencyWhile` in the constructor,
and change what the idle timeout means. The window is also narrow — a table with
two players at it is never evicted, because the 120 Hz loop is a pending timer —
and the loss is the same one the idle timeout inflicts a minute later anyway.
The consequence is written into the module docstring rather than left for a
reader to discover.

**What I think should happen.** The judge should decide whether "resumed score
and all" is a guarantee or a courtesy. If it is a guarantee, the fix is one
`storage.put` on each transition and a `blockConcurrencyWhile` read on the way
in, and it wants its own acceptance criterion — not a quiet addition here.

### Deviations

**The two buttons (S3, S4)**

- **The chooser's markup is a `div`, not a `form`.** With the typed field and its
  submit button gone there is nothing left to submit, and a `<form>` whose only
  two children are `type="button"` buttons invites somebody to wire a submit
  handler back into it. `#choose`, its class and every test locator are unchanged.
- **The second button is renamed in its text, not its id.** The plan says
  `#create-table` "is renamed for what it does". It reads **Play with a friend**;
  the id stays `create-table`, because changing it would edit five tests in
  `invite.spec.ts` that have nothing to do with this work item and gain nothing a
  player can see.
- **One recovery control rather than two.** `#recover-action` is a single button
  whose label and action follow the dead end the page is on: **Start a game of
  your own** from `refused`, which mints a table and shows the link (AC4), and
  **Start again** from `lost`, which goes back to the chooser (AC5). Only one is
  ever reachable at a time, so a second permanently hidden button would be a
  thing to keep in step for nothing.
- **Returning to the chooser also clears the address bar.** `?table=…` still
  named the game just left, and a phone reloading a backgrounded tab would walk
  straight back into the dead end the control exists to escape.
- **`showLabels` now writes the scoreboard's names in every mode.** It used to
  return early away from a table, which left "You" and "Opponent" on screen for a
  page that had just come back to the chooser.
- **The README was rewritten where it described the typed-id path**, and its
  paragraph ending "making a held table cheap is what WebSocket hibernation would
  be for" now describes what was built. Not in the plan; documentation that
  describes a deleted feature is a defect of the same change.

**The seat guard (S2)**

- **The guard is a named method.** `setInput` rather than a bare `if` at the call
  site, so it reads the way `markAlive` and `rematch` — the two siblings the plan
  names — already read.

**Hibernation (S5, S6)**

- **The idle timeout stays a `setTimeout`; only the liveness timeout became an
  alarm.** Three reasons: an object has one alarm and the liveness deadline is
  the one with sockets answering to it; the idle timer only exists while nobody
  is seated, so it holds nothing open that AC6 is about; and the minute it keeps
  the object resident is exactly what lets a player who dropped out come straight
  back to the game they were in, which `table.spec.ts` AC7 asserts.
- **Seats are tags, as planned — plus an attachment.** `serializeAttachment`
  carries the moment a socket sat down. Without it, an object revived by an alarm
  has no evidence at all for a socket that has not beaten yet, and would take the
  seat of a player who arrived a moment before the deadline. That case has its
  own test, and removing the attachment reddens it.
- **A `departed` set beside the runtime's own list.** `getWebSockets()` goes on
  listing a socket while its close is in flight and after it errors — both
  measured, not assumed — so "who holds this paddle" cannot be read off the tag
  alone. Held in memory, which is sound: the inconsistency lasts as long as the
  instance, and an evicted one comes back to a runtime that has finished
  forgetting.
- **`dropSilent` vacates before hanging up**, where it used to close first. A
  socket that has begun closing no longer counts as holding its paddle, so
  closing first would leave `vacate` with nothing it recognised.
- **The heartbeat frame is a shared constant the client sends verbatim.**
  `HEARTBEAT_FRAME` in `src/net/protocol.ts`, sent by `beat()` rather than
  stringified at the call site: the runtime compares byte for byte, and a beat
  that misses by a character is a beat the object is woken for once a second per
  socket, which is the saving gone.
- **The auto-response reply is not a `ServerMessage`.** `{"kind":"beat"}`, which
  `parseServerMessage` drops. A pair must name some response and nothing needs
  this one; naming a real kind would invite a client to depend on a message the
  object never sent.

**The worker test harness**

- **`worker/tests/support/workers.ts` gained a fake `DurableObjectState`** —
  tags, attachments, the auto-response pair and the alarm — because a hibernating
  table reaches for all of them. The three existing worker test files changed in
  two lines each: the type of `runtime`, and `new Table(runtime.state, env)` in
  place of `new Table({} as DurableObjectState, env)`. **No assertion in them was
  touched.**
- **Auto-responses are recorded in a socket's `answered`, not its `heard`.** The
  existing tests assert exactly what the *table* said to a browser, and a runtime
  beat landing in that list would break assertions about the game protocol with
  something that is not part of it. The split is also what the new AC6 test reads.
- **`liveness.test.ts`'s "does not read a beat as a request for another game"
  now passes for a second reason.** The beat is answered by the runtime and never
  reaches the object at all. The object still handles a literal `alive` message,
  for any client whose frame does not match the pair.

**Coverage (S7)**

- **The three deleted typed-id tests were replaced in the files they left.** Not
  to keep a counter happy — `/quorum:guard` flags any file that loses a test
  case, and it was right to: the behaviour those three covered still exists, at
  the surface that survived them. A link now has to go straight into a game
  (`choose.spec.ts`), a URL naming nothing usable has to fall back to the
  question rather than open a socket on it (`choose.spec.ts` — the empty-id test
  in its new clothes), and a game whose opponent left has to offer its link again
  (`invite.spec.ts` — what retyping the id used to do for a third arrival). All
  three were untested before.
- **AC3 has no new test.** `invite.spec.ts` "AC8: opening the link in a second
  browser joins the same table" already opens the link the first page displayed
  in a second browser and asserts both halves of AC3 — seated opposite each
  other, and agreeing on the score. A second test of it would be a copy.
- **AC7 under hibernation is asserted in the worker project**, where the object
  can be evicted outright by putting a second `Table` over the same state. The
  behavioural pair in `liveness.spec.ts` still runs unchanged in substance
  against a real `wrangler dev`.

### Measured, not assumed

The plan measured C1 with a throwaway Worker. Four more facts were measured the
same way before the design was settled, under this project's `wrangler dev`:

- `getWebSockets()` inside `webSocketClose` **still lists the closing socket**,
  with a `readyState` that is no longer open; it is gone by the next event.
- An auto-response **does not run `webSocketMessage`**, and
  `getWebSocketAutoResponseTimestamp` is `null` until the first beat.
- `getTags` works inside `webSocketClose`, for the socket that is closing.
- A server-initiated `close()` leaves the socket listed for the rest of that
  invocation and delivers `webSocketClose` afterwards.

### Verification

- **Unit:** 146 across the two vitest projects (`unit` and `worker`), up from 127
  — one typed-id assertion rewritten, and nineteen cases added for AC8, AC9, AC6
  and AC7.
- **Behavioural:** 79 Playwright tests across chromium and mobile-chrome against
  a real `wrangler dev`, up from 74: three typed-id tests removed, five added
  (AC4, AC5, and the three replacements above).
- Both suites green on macOS/Node 22.23.2 and again in a `node:22-bookworm`
  container matching the CI job, with `npm ci` and a fresh browser.
- **Mutation-checked**, each reverted after: the seat guard removed (AC8 test
  red), the seat tag dropped, `setWebSocketAutoResponse` removed, the attachment
  ignored (one hibernation test red each), and `started = false` dropped from the
  teardown (both new behavioural tests red).
