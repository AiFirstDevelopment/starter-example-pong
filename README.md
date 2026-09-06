# Pong

Pong in the browser, on your own or against somebody else. The three things that
can happen to the ball each make their own sound: a paddle strike, a wall
strike, and the ball leaving the court are told apart by ear without looking at
the screen.

The page opens by asking which game you want, and there are two answers.
**Single player** gives you the left paddle and the computer the right one,
exactly as it always has. **Play with a friend** makes a game on the spot and
shows you a link to send to whoever you want to play; the first person to open
it takes the other paddle. There is nothing to type and nothing to agree
beforehand: the rendezvous behind the link has an id, but it is plumbing and the
page never shows it to you.

## Playing

| Control | Does |
|---|---|
| any key except `M`, or a click on the court | serve, and start a new game once one has been won |
| touching the court | the same, on a phone: the touch starts the game and the drag it turns into moves the paddle |
| moving the mouse | put your paddle under the pointer, wherever on the page it is |
| `↑` / `W` | move your paddle up |
| `↓` / `S` | move your paddle down |
| `M` | mute and unmute — the button under the court does the same |

The mouse works outside the canvas as well as over it: take the pointer above
the court and the paddle rests against the top, below it and it rests against
the bottom. Mouse and keys share the paddle, and the most recent of the two
wins — move the mouse and the mouse has it, press a movement key and the keys
do.

First to 11 points wins. Browsers only allow sound to start from a gesture, so
the court is silent until you start — moving the mouse is not one, which is why
a click starts the game and a mousemove does not. A finger is different in kind:
putting it on the court is a gesture, so it starts the game and the sound at
once, and the drag it becomes moves the paddle without your having to lift and
touch again. The line under the court says whichever of the two your device
has.

**Known behaviour:** the paddle does not follow the *pointer* until the game has
started. The court is deliberately still before the first key or click, so a
mousemove in that moment sets where the paddle will go without moving it, and
the paddle arrives under the pointer on the click that starts play. This is a
decided trade-off against keeping the opening court silent and motionless, not
an oversight — and it is a trade-off for a pointer that has a button. A finger
has none, so on a touch device the court is not still: the touch itself starts
the game.

## Playing somebody else

**Play with a friend** mints an id of an adjective, an animal and three digits —
`mute-harrier-553` — and shows you the whole URL that joins it, with a button
that hands it to the platform's share sheet or, failing that, the clipboard.
Where the browser can do neither, the URL is still on screen to select and copy
by hand, and the page says so rather than letting the button do nothing. The
words are why it is not random characters: a link built of them survives being
read out, retyped or mangled by a chat client in a way that `k7m-q2x-9fp` does
not.

The first to arrive gets the left paddle, the second the right, and the
scoreboard tells each of them which is theirs. A third person opening the same
link is told the game already has two players, and offered a game of their own
to share instead; the two playing are not interrupted. A player whose connection
goes is offered the way back to the opening question, rather than being left on
a screen only a reload escapes.

There is no lobby and no matchmaking, and minting an id does not reserve it: the
first two sockets take the table. An id is a rendezvous string, and two games
minted onto the same one would collide — which is why one is drawn from 1150
adjectives, 317 animals and 900 numbers, 328 million in all.

The words come from `unique-names-generator`; the corpus does not. The package's
list is general purpose, and a general-purpose list reaches `naked-beaver-417`
about once in five to twenty thousand creations — on an id whose whole job is to
be sent to somebody. So the list is curated here, in `src/net/words.ts`, and
curated generously: words that are innocuous alone but ugly beside an animal
come out too, and so do inflections and near-synonyms of anything already on the
list, and whole classes of word where blocking part of one only raises the
question of where the class ends. That is where the 1150 and the 317 come from,
and the headroom over the space this needs is what makes being strict free.

When the game is won, either player can start another with the gesture that
starts a single-player game — a key, a click, or a finger on the court. Both
browsers go back to 0-0 and the ball is served again; neither has to leave the
table and come back.
Only a finished game restarts: the same gesture in the middle of a rally does
nothing, and the table decides that, not the browser asking.

When a player leaves, the other is told and the ball stops where it is; the
freed paddle goes to whoever types the id next, and the game carries on from the
score it was at. There is no reconnecting — a player who leaves has left, and
the seat is anyone's. A table nobody is at at all is thrown away after a minute,
so typing that id again then starts a fresh game at 0-0 rather than resuming an
abandoned one.

At a table the server holds the game. Your own paddle is drawn from your own
input the instant you move it, so it never waits for a round trip; the ball, the
score and the other paddle come from the server, and the server is right.

## Running it

```bash
npm install
npm run dev        # development server
npm run build      # typecheck and bundle into dist/
npm run preview    # serve the built bundle on http://localhost:4173
npm run dev:table  # the table server, on http://localhost:8787
```

`npm run dev` serves the page and `npm run dev:table` serves the tables. Only
the second is needed for a two-player game; single player never talks to it, and
the page reads the table server's address from `VITE_TABLE_URL` — unset, it
falls back to its own origin.

Node 22 or later: the table server is a Cloudflare Worker and `wrangler` needs
it. `.nvmrc` says so, and CI reads that.

### `?seed=` and `?table=`

Either parameter answers the opening question, so the page goes straight into
that game rather than asking.

`?seed=1` (any whole number) is single player with a seeded generator: every
serve, bounce and point plays out identically on each load — useful for
reproducing a rally, and what the replay test relies on. Without the parameter
the seed comes from the clock, so every visit differs. A seed means nothing at a
table, where the server holds the generator.

`?table=mute-harrier-553` goes straight to that table, which is what makes a
game something one person can send another. It is what **Play with a friend**
hands you: the link shown while you wait is this parameter with the id the page
minted, and it is the only place a player ever meets that id.

## Deploying

Two deploys, because a Durable Object cannot live on Pages:

```bash
npm run deploy         # both, table server first
npm run deploy:table   # the Worker holding the tables
npm run deploy:site    # the page, onto Pages
```

| Piece | Where |
|---|---|
| the page | `https://pong-3su.pages.dev` (Cloudflare Pages project `pong`) |
| the tables | `https://pong-table.joelstevick.workers.dev` (Worker `pong-table`) |

The project is `pong` but the site is served at `pong-3su.pages.dev`: the bare
`pong.pages.dev` subdomain was already taken by somebody else, so Pages gave
this project a suffixed one. The suffixed host is the real one, and it is the
host `ALLOWED_ORIGINS` below has to name — an allow-list written against
`pong.pages.dev` would refuse every player on the deployed site.

The bundle is told the table server's address at build time through
`VITE_TABLE_URL`, which `.env.production` sets to the Worker above. Point it
somewhere else — `ws://127.0.0.1:8787` — to build a page against a local
`wrangler dev`. Unset, the page falls back to its own origin.

The table server is deployed first: a page that goes out before the tables it
talks about would offer a game that cannot be joined.

### Who may open a table

A table id is the only credential, so the Worker is deployed with two checks in
front of it, both in `worker/wrangler.toml` and both applied before a table is
addressed — a Durable Object that has been addressed is resident and billed
whether or not the request that made it was welcome.

| Check | Setting | What it is worth |
|---|---|---|
| the pages a browser may open a table from | `ALLOWED_ORIGINS` | hygiene: it stops another site embedding these tables, and nothing else — `Origin` is a header only browsers are bound by |
| how often one address may ask | `[[ratelimits]]` | the protection: thirty a minute, counted at the edge by `CF-Connecting-IP` |

`ALLOWED_ORIGINS` is a comma-separated list of origins, where a leading `*.`
stands for exactly one label — which is what admits the per-deployment hostname
Pages gives every push without admitting the rest of `pages.dev`. **Deploying
the page anywhere else means adding that origin here**, or the Worker will
refuse every player on it.

Neither check does anything about a table that has already been opened. So a
seat is given back after `LIVENESS_TIMEOUT_MS` — ninety seconds — of hearing
nothing at all from the browser behind it. A player who has simply stopped moving
is not silent: their browser beats once a second when it has nothing else to say,
which is what separates a parked paddle from a killed tab, a closed laptop or a
cut network.

That does not bound somebody who means it — a script that answers the heartbeat
keeps its table — so a held table is made cheap instead, through WebSocket
hibernation. Sockets are accepted with `state.acceptWebSocket` and carry the
paddle they hold as a tag; the heartbeat is answered by the runtime itself
through `setWebSocketAutoResponse`, without waking the object; and the liveness
deadline is an alarm rather than a timer, because a pending timer is one of the
things that keeps an object resident. So a table with one player waiting at it
can be evicted entirely and brought back by the first thing that needs it. A
table with two people at it stays resident and should: it is simulating a rally
at 120 Hz. The one thing an eviction costs is the game itself — a table brought
back is at 0-0 — which is the same bargain the idle timeout already struck.

## Tests

```bash
npm test           # unit tests, then the behavioural suite
npm run test:unit  # Vitest, two projects: `unit` and `worker`
npm run test:e2e   # Playwright: the game in a real browser
```

Vitest runs two projects, because the two halves are compiled against different
types: `unit` is `tests/unit/`, the browser's code under the root `tsconfig.json`,
and `worker` is `worker/tests/`, which drives the Durable Object and its entry
against fake bindings under `worker/tsconfig.json` — the only place the Workers
types exist. That second project is where the door checks can be shown to happen
*before* a table is addressed, which no test outside the Worker can see — and
where the table is evicted outright, by putting a second object over the same
state, which is the only way to show that a seat and its deadline survive
hibernation.

The Playwright suite builds the app and drives the built bundle through
`vite preview`, pressing real keys. Two boundaries are substituted: the clock
is Playwright's, so frames advance the same number of times every run, and
`window.AudioContext` is replaced by a recorder — Playwright cannot hear, so
the tests assert on the waveform, pitch and length the game asked the browser
to play. The score is read from the DOM and the court is read back out of the
canvas.

The two-browser tests are different in kind. They start a second server — a real
`wrangler dev` running the real Durable Object — and open two or three browser
contexts against it, and they cannot freeze the clock: a server and two browsers
have no clock to share. So they run on real time and poll for what the pages
converge to rather than asserting on a particular frame. The table server they
run against is started with a three-second idle timeout instead of the minute a
real one gets, and a five-second liveness timeout instead of the ninety seconds,
so a test can watch a table expire and a silent socket lose its seat without
costing the suite minutes.

The first run needs a browser binary:

```bash
npx playwright install chromium
```

## Layout

```
src/
  main.ts        the loops: one against the computer, one against a person
  audio.ts       the three tones; the only module that touches Web Audio
  input.ts       keyboard, mouse and touch handling
  render.ts      draws the state onto the canvas, between two ticks
  session.ts     which game is being played, how its connection is doing, and
                 the URL that joins it
  share.ts       handing that URL over: share sheet, clipboard, or neither
  status.ts      the line under the court, for both games
  game/
    state.ts     the shape of a game, its constants and its phase changes
    step.ts      one tick: motion, collisions, scoring, and what happened
    cpu.ts       where the computer wants its paddle
    rng.ts       the seeded generator behind `?seed=`
  net/
    protocol.ts  what a table and a browser say to each other
    table.ts     the browser's end of a table socket
worker/
  table.ts       the Durable Object: one per table id, holding one game
  slots.ts       which paddle an arrival gets, or none
  origins.ts     which pages a browser may open a table from
  limit.ts       how often one address may ask for one
  tests/         the Worker's own unit tests, run as the `worker` project
  wrangler.toml  the table server's configuration
```

`src/game/` is pure: no DOM, no clock, no randomness that is not carried in the
state. That is what lets a rally be replayed exactly, and the collision rules be
tested directly.

The Durable Object imports `src/game/` directly rather than keeping a copy, so
the server and the browser cannot drift apart in the rules. `step()` takes both
paddles' inputs; passing `null` for the right-hand one leaves that side to the
computer at the computer's own speed, which is what single player does and why
adding a second human changed nothing about the first game.
