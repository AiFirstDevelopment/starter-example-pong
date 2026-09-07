# Review 001 — behavior

- **Lens:** behavior
- **Verdict:** findings
- **Diff range:** d853c07...HEAD

## Findings

### F1 — minor — `src/main.ts:178`

**Claim:** A socket that stalls instead of failing leaves the player on "Joining the game…" with no recovery control and no chooser, and reloading retries the same stalled table, so nothing escapes it.

**What:** `deadEnd()` returns a dead end only for `session.connection === 'refused'` or `'lost'`, so `showRecover()` never offers the AC5 way out while the connection is `connecting`. The address bar is rewritten to `?table=<id>` (src/main.ts:574) before the socket opens, so a reload re-enters the same stuck state.

**Failure scenario:** Reproduced twice against the built app. (a) I put a TCP listener on the table-server port that accepts the connection and never answers — a hung proxy, captive portal or wedged edge — then pressed "Play with a friend". The address bar became http://localhost:4188/?table=tasteless-antlion-295, the line read "Joining the game…", #recover and #choose stayed hidden, and it was still exactly that after 60 s; a reload (what a player would try) produced the same stuck screen again, then another 20 s of it. Only hand-editing the URL escapes — worse than the "dead screen that only a reload escapes" AC5 exists to prevent. (b) The same gap mid-game: with Chromium put offline while seated, the page's socket was never closed, so the court froze at 1-0 with an empty status line and no recovery control for the 34 s I watched. The refused and dropped-socket paths, which fire close/error, are handled correctly.

**Suggested direction:** Give the client a bound on the connecting state (and optionally on silence from a seated socket) that turns into the existing `lost` state, so the recovery control the change already added covers a connection that stalls as well as one that is refused or dropped.

## Notes

Driven as a user against the real artifact: `VITE_TABLE_URL=ws://127.0.0.1:8899 vite build` + `vite preview --port 4188`, and `wrangler dev --config worker/wrangler.toml --port 8899 --local --var IDLE_TIMEOUT_MS:60000 --var LIVENESS_TIMEOUT_MS:8000`, with Chromium contexts standing in for each player. No test harness was run and no source was modified; both servers were stopped afterwards and the working tree is as I found it (docs/work/two-buttons-and-hibernation/state.json was already modified). AC1-AC5 and AC7 all held as written, including the copy change PLAN DEFECT 1 describes (no id is shown as a value of its own anywhere; it appears only inside the invite URL). AC6 is not observable from outside the Durable Object, so I could only corroborate it indirectly: a lone waiting player survived 90 s, past both the 8 s liveness timeout and the 60 s idle timeout, and a friend then joined normally. AC8 (a stale socket setting a seat's input) is not reachable from the client surface, and AC9 is a unit-test criterion; both are out of this lens's reach. The per-address rate limit did not engage in local dev even after 40 tables in a minute, so I could not exercise what a rate-limited player sees.
