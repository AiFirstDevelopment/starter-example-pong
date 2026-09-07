/**
 * The table: one Durable Object per table id, holding one game of Pong.
 *
 * The id *is* the rendezvous. `idFromName(tableId)` sends everyone whose link
 * carries the same string to the same object, so there is no registry to keep
 * and no matchmaking to do — which is exactly what the user asked for,
 * collisions included.
 *
 * The object owns the game. It runs the same fixed-timestep loop the browser
 * runs at home, over the same `step()` imported from `src/game/`, so the server
 * and the client cannot drift apart in the rules. What the browsers get is
 * snapshots; the score and the ball are never theirs to decide.
 *
 * **It hibernates while it waits.** A Durable Object is billed for the time it
 * is resident, and a table with one player at it has nothing to compute: the
 * ball does not move until both paddles are held. So the sockets are accepted
 * through `state.acceptWebSocket` rather than `accept()`, the runtime answers
 * the heartbeat by itself through `setWebSocketAutoResponse`, and the liveness
 * deadline is an alarm rather than a timer — which is what lets the runtime
 * evict the object entirely between one arrival and the next, and bring it back
 * on the first thing that actually needs it.
 *
 * Everything an evicted object has to remember therefore lives outside its
 * fields: which paddle a socket holds is a **tag** on that socket, when it was
 * seated — and whether it has since given the paddle up — is its **attachment**,
 * when it last spoke is the runtime's own auto-response timestamp, and the
 * deadline is the alarm. The fields below are a resident object's conveniences,
 * and every one of them is either rebuilt or harmlessly empty after a revival.
 *
 * The departure flag is on the attachment for a reason worth stating: a tag
 * cannot be removed, and the runtime goes on listing a socket that errored, so
 * the flag is the *only* thing that tells a paddle's holder from the browser
 * that used to hold it. Kept in a field it would be empty on a revived object,
 * and the socket whose seat was handed on would steer the new occupant's paddle
 * — which is the very thing AC8 exists to forbid.
 *
 * The one thing that does not survive is the game itself, which is the same
 * bargain the idle timeout already struck: an evicted table comes back at 0-0.
 * A table with two people at it is never evicted — the loop is running, which
 * is a pending timer — so this can only reach a game whose second player left.
 */

import {
  FIXED_DT_MS,
  HEARTBEAT_FRAME,
  HEARTBEAT_REPLY,
  IDLE_TIMEOUT_MS,
  LIVENESS_TIMEOUT_MS,
  REFUSED_CLOSE_CODE,
  SILENT_CLOSE_CODE,
  SNAPSHOT_INTERVAL_MS,
  normaliseTableId,
  parseClientMessage,
  type ServerMessage,
  type Slot,
} from '../src/net/protocol';
import { createState, startGame, type GameState } from '../src/game/state';
import { NO_INPUT, step, type GameEvent, type Input } from '../src/game/step';
import { callerAddress, withinRate, type RateLimiter } from './limit';
import { originAllowed } from './origins';
import { assignSlot } from './slots';

export interface Env {
  TABLE: DurableObjectNamespace;
  /**
   * How long a table with nobody at it survives, in milliseconds. Configured
   * so the behavioural tests can watch a table time out without waiting the
   * minute a real one waits; unset, tables get the minute.
   */
  IDLE_TIMEOUT_MS?: string;
  /**
   * How long a seated socket may say nothing before its seat is taken back, in
   * milliseconds. Configured for the same reason `IDLE_TIMEOUT_MS` is: a suite
   * cannot wait the minute and a half a real socket gets. Unset, they get it.
   */
  LIVENESS_TIMEOUT_MS?: string;
  /**
   * The pages a browser may open a table from, comma separated. A `var` rather
   * than a constant so that adding a domain is a configuration change; see
   * `origins.ts` for what a `*` in one means.
   */
  ALLOWED_ORIGINS?: string;
  /**
   * Cloudflare's rate-limit binding, if this runtime has one. Optional because
   * a local `wrangler dev` may not, and `limit.ts` says what that means.
   */
  LIMITER?: RateLimiter;
}

/** A gap this long is a stalled server, not time to simulate. Same cap as the client's. */
const MAX_FRAME_MS = 250;

/** The prefix a table socket is addressed at: `/table/<id>`. */
const TABLE_PATH = '/table/';

/** A `var` read as milliseconds, or the constant when it says nothing usable. */
function readTimeout(configured: string | undefined, fallback: number): number {
  const value = Number(configured);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

/** The two paddles, in the order they are handed out. */
const SLOTS: readonly Slot[] = ['left', 'right'];

/**
 * What a seated socket carries with it across an eviction.
 *
 * `seatedMs` is the moment it sat down, and it is carried because nothing else
 * can supply it: an object woken by an alarm has no memory of anybody arriving,
 * and a socket that has not beaten yet has no auto-response timestamp either.
 * Without this floor the first alarm after a revival would find no evidence of
 * life for a player who sat down a second ago and take their seat away.
 *
 * `departed` is the same story told about the other end of a seat. A tag cannot
 * be taken off a socket, and the runtime goes on listing one that errored, so
 * the *only* thing separating "holds this paddle" from "used to" is this flag —
 * and it has to be as durable as the tag it corrects. Held in a field instead,
 * it would be empty on a revived object, and the socket whose seat was handed on
 * would be read straight back as the holder.
 */
interface Seated {
  seatedMs: number;
  /** Set once this socket has given the seat up. Never unset: seats are not reused. */
  departed?: true;
}

/** What this socket is carrying, or nothing if it never sat down. */
function carried(socket: WebSocket): Seated | null {
  return socket.deserializeAttachment() as Seated | null;
}

/** When this socket sat down, or 0 if it never did. */
function seatedMs(socket: WebSocket): number {
  const held = carried(socket);
  return typeof held?.seatedMs === 'number' ? held.seatedMs : 0;
}

/** Whether this socket has already given up the paddle its tag still names. */
function hasDeparted(socket: WebSocket): boolean {
  return carried(socket)?.departed === true;
}

/**
 * Note that this socket no longer holds its paddle.
 *
 * On the attachment rather than in a set, because the tag that says which paddle
 * is the runtime's and outlives every instance: a correction kept in memory
 * lasts only as long as the object, and this table is built to be evicted. The
 * seating time is carried through so `lastHeardMs` keeps its floor for the
 * moment between vacating and the socket actually going.
 *
 * Guarded like `send` and `hangUp`: a socket the runtime has finished with
 * throws here, and a throw would take down the `vacate` that frees the seat —
 * the paddle would be stuck for a browser that has already gone. A socket the
 * runtime has finished with is one `getWebSockets` no longer lists, so the write
 * that failed had nothing left to correct.
 */
function markDeparted(socket: WebSocket): void {
  try {
    socket.serializeAttachment({ seatedMs: seatedMs(socket), departed: true } satisfies Seated);
  } catch {
    // Already gone from the runtime's list, which is the same answer.
  }
}

export class Table {
  private readonly state: DurableObjectState;
  /** What each player last asked for. A player who says nothing keeps asking for it. */
  private readonly inputs = new Map<Slot, Input>();
  /**
   * When each seat was last heard from, as far as *this* instance knows.
   *
   * A hint rather than the record. The record is spread across the runtime — the
   * auto-response timestamp of each socket, and the moment it sat down — because
   * an evicted object remembers nothing; see `lastHeardMs`, which is the answer
   * all three go into. This map is the one of the three that a real message
   * updates, and it is empty on a revived object, which is correct: a message
   * this object never saw is not a message it can vouch for.
   */
  private readonly heardMs = new Map<Slot, number>();
  private game: GameState;
  private loop: ReturnType<typeof setInterval> | null = null;
  private idle: ReturnType<typeof setTimeout> | null = null;
  private lastTickMs = 0;
  private accumulator = 0;
  private readonly idleTimeoutMs: number;
  private readonly livenessTimeoutMs: number;

  constructor(state: DurableObjectState, env: Env) {
    this.state = state;
    this.idleTimeoutMs = readTimeout(env.IDLE_TIMEOUT_MS, IDLE_TIMEOUT_MS);
    this.livenessTimeoutMs = readTimeout(env.LIVENESS_TIMEOUT_MS, LIVENESS_TIMEOUT_MS);
    this.game = createState(Date.now() | 0);
    // The heartbeat is answered by the runtime, not by this object: a beat that
    // woke the table once a second per socket would keep resident exactly the
    // table this is all for — the one with a single player waiting at it. Set
    // here, so a revived object re-registers it as it comes back.
    this.state.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(HEARTBEAT_FRAME, HEARTBEAT_REPLY),
    );
  }

  fetch(request: Request): Response {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return new Response('a table is played over a websocket', { status: 426 });
    }

    const pair = new WebSocketPair();
    const client = pair[0];
    const server = pair[1];

    const slot = assignSlot(this.seated());
    if (slot === null) {
      // Both paddles are taken. The refusal is a message and then a close, and
      // it happens on this socket alone: the two already playing are not
      // written to, not stepped differently, and never hear about it.
      //
      // It is told rather than refused at the handshake because a browser is
      // shown a failed handshake as an anonymous error — no status, no body —
      // and AC4 asks for a message that says the game is full.
      //
      // Accepted with no tag at all, which is what says it holds no seat: it is
      // in `getWebSockets()` for the moment it takes to close, and a socket
      // without a paddle's tag can neither be found by one nor free one.
      this.state.acceptWebSocket(server);
      send(server, { kind: 'refused' });
      server.close(REFUSED_CLOSE_CODE, 'table in use');
      return new Response(null, { status: 101, webSocket: client });
    }

    // The tag is the seat, and it is on the socket rather than in a field
    // because a field does not survive the object being evicted while somebody
    // waits — which is the whole point of accepting it this way.
    this.state.acceptWebSocket(server, [slot]);
    server.serializeAttachment({ seatedMs: Date.now() } satisfies Seated);
    this.seat(slot, server);
    return new Response(null, { status: 101, webSocket: client });
  }

  /**
   * A browser has said something.
   *
   * The runtime calls this rather than a listener registered when the socket was
   * accepted, because there is no listener left to call after an eviction — and
   * so the seat this socket holds is read back off it rather than closed over.
   */
  webSocketMessage(socket: WebSocket, raw: string | ArrayBuffer): void {
    const slot = this.slotOf(socket);
    if (slot === null) {
      // A socket that was turned away at the door, still talking. It holds no
      // paddle and nothing it says is about one.
      return;
    }
    const message = parseClientMessage(raw);
    if (message === null) {
      return;
    }
    // Whatever the browser said, saying it is the sign of life — and a player
    // who has stopped moving says nothing else at all. The beat itself never
    // reaches here: the runtime answers it, and its timestamp is the sign of
    // life for a socket that has nothing else to say.
    this.markAlive(slot, socket);
    if (message.kind === 'input') {
      this.setInput(slot, socket, message.input);
      return;
    }
    if (message.kind === 'alive') {
      return;
    }
    this.rematch(slot, socket);
  }

  /**
   * A browser has gone. Its paddle is not its own any more.
   *
   * The code and the reason are the runtime's to hand over and this table's to
   * ignore: a seat comes back whether the browser said goodbye politely, was
   * hung up on for silence, or simply vanished.
   */
  webSocketClose(socket: WebSocket, _code: number, _reason: string, _wasClean: boolean): void {
    this.leave(socket);
  }

  /**
   * A socket has broken. Same answer as a close: the browser is not coming back
   * for this game, and holding its paddle would lock the table.
   */
  webSocketError(socket: WebSocket, _error: unknown): void {
    this.leave(socket);
  }

  /** The liveness deadline has come round. */
  alarm(): void {
    this.dropSilent();
  }

  private leave(socket: WebSocket): void {
    const slot = this.slotOf(socket);
    if (slot === null) {
      return;
    }
    this.vacate(slot, socket);
  }

  /** Which paddle this socket holds, off the tag it was accepted with. */
  private slotOf(socket: WebSocket): Slot | null {
    for (const tag of this.state.getTags(socket)) {
      if (tag === 'left' || tag === 'right') {
        return tag;
      }
    }
    return null;
  }

  /**
   * The socket holding `slot`, or `undefined` when the paddle is free.
   *
   * Asked of the runtime rather than of a field, because the runtime is the one
   * thing that still knows after an eviction. Two of its answers are not seats:
   * a socket whose seat has already been given up (see `markDeparted`), and one
   * that is no longer open — a close in flight is still listed, and a paddle is
   * not held by a connection that is on its way out. Both are read off the
   * socket, so this answers the same on a revived object as on the one that
   * seated everybody.
   */
  private socketAt(slot: Slot): WebSocket | undefined {
    for (const socket of this.state.getWebSockets(slot)) {
      if (hasDeparted(socket) || socket.readyState !== WebSocket.READY_STATE_OPEN) {
        continue;
      }
      return socket;
    }
    return undefined;
  }

  /** The paddles that are held, which is what an arrival is assigned around. */
  private seated(): Slot[] {
    return SLOTS.filter((slot) => this.socketAt(slot) !== undefined);
  }

  /** Put an arriving player on `slot` and tell both ends where they stand. */
  private seat(slot: Slot, socket: WebSocket): void {
    const seatedNow = this.seated().length;
    if (seatedNow === 1) {
      // This socket is the one: the table was empty a moment ago.
      this.cancelIdleTimer();
    }

    this.inputs.set(slot, NO_INPUT);
    // Arriving is the first sign of life. The browser's heartbeat carries it on.
    this.heardMs.set(slot, Date.now());
    this.scheduleSilenceCheck();

    send(socket, { kind: 'welcome', slot });
    send(socket, { kind: 'opponent', present: seatedNow === 2 });
    if (seatedNow === 2) {
      this.tell(other(slot), { kind: 'opponent', present: true });
      // Two players is what starts a game. A game already in progress — one
      // whose player left and whose seat this is — is picked up where it was
      // left, score and all, *if this object still has it*; `startGame` leaves
      // a rally alone. It may not: a table waiting with one player is evictable
      // now, and an evicted one comes back at 0-0. See the module docstring.
      this.game = startGame(this.game);
      // And two players is what starts the broadcast. The player already here
      // gets the court from the loop's first tick, a thirtieth of a second away.
      this.startLoop();
      return;
    }

    // Alone at the table, so there is no loop and nothing moving to report: one
    // court, once, so the wait is spent looking at the score and the still court
    // rather than at a blank canvas (AC4).
    send(socket, { kind: 'snapshot', state: this.game, events: [] });
  }

  /**
   * A player has gone. Free their paddle and tell whoever is left.
   *
   * The game is not thrown away *here*: it stops where it is, and the next
   * arrival takes the free paddle and carries on with the score as it stands.
   * Two things do discard it. The idle timeout, deliberately, which is what
   * makes an abandoned table start over rather than resume — and an eviction,
   * which is not deliberate at all: the game is a field and this object is now
   * built to be evicted while somebody waits alone at it. See the module
   * docstring; that is a known loss, not a promise this method can keep.
   */
  private vacate(slot: Slot, socket: WebSocket): void {
    if (!this.stillTheirs(slot, socket)) {
      return;
    }
    markDeparted(socket);
    this.inputs.delete(slot);
    this.heardMs.delete(slot);
    this.tell(other(slot), { kind: 'opponent', present: false });

    // Whoever has gone, the game has stopped: the ball only moves while both
    // paddles are held, so a loop still running would send the same court
    // thirty times a second to nobody who needs it (AC3).
    this.stopLoop();
    // Whoever is left decides when the table next needs looking at, and a table
    // nobody is at needs no deadline at all.
    this.scheduleSilenceCheck();

    if (this.seated().length === 0) {
      this.startIdleTimer();
      return;
    }
    // The player still here gets one last court, so what they are looking at is
    // where the game stopped rather than the frame before it did.
    this.tell(other(slot), { kind: 'snapshot', state: this.game, events: [] });
  }

  /**
   * Whether this socket is the one giving `slot` up.
   *
   * Deliberately weaker than `socketAt(slot) === socket`, which is the check
   * everything a socket *asks for* is measured against. A socket being vacated
   * is, by construction, on its way out: its close is in flight, so `socketAt`
   * has already stopped counting it, and the strict check would decline to free
   * the very seat it is being told about. What must not happen is a socket
   * freeing a seat that has since been handed to somebody else — so the answer
   * is no once the seat has been given up, and no once anybody else holds it.
   */
  private stillTheirs(slot: Slot, socket: WebSocket): boolean {
    if (hasDeparted(socket)) {
      return false;
    }
    const holder = this.socketAt(slot);
    return holder === undefined || holder === socket;
  }

  /**
   * Drive a paddle, if this socket is the one holding it.
   *
   * The same check `markAlive` and `rematch` make, and here for the same reason:
   * a seat is freed by a close *or an error*, and an errored socket may still be
   * able to speak. Without this, a browser whose seat was handed to the next
   * arrival goes on steering that paddle — the new occupant's paddle — for as
   * long as its connection survives, which is somebody else's game being played
   * by somebody else's hand.
   */
  private setInput(slot: Slot, socket: WebSocket, input: Input): void {
    if (this.socketAt(slot) !== socket) {
      return;
    }
    this.inputs.set(slot, input);
  }

  /**
   * Play another game, if this socket is in a position to ask for one.
   *
   * Two checks and no more. The socket has to be the one holding this seat —
   * a player who has left, or a third browser that was turned away, is asking
   * about somebody else's game — and `startGame` decides the rest: it returns
   * the game untouched unless it is `idle` or `game-over`, so a rematch that
   * arrives mid-rally does nothing to the two people in the rally.
   *
   * The new court is sent straight away rather than left to the next tick, so
   * both browsers take the winner line down at the same moment, and so the
   * player waiting alone at a finished table — where there is no tick — sees
   * an answer at all. Nothing is sent when nothing started: `startGame` hands
   * back the very state it was given, and a seated player pressing keys through
   * a rally should not be able to ask for a broadcast to both browsers.
   */
  private rematch(slot: Slot, socket: WebSocket): void {
    if (this.socketAt(slot) !== socket) {
      return;
    }
    const started = startGame(this.game);
    if (started === this.game) {
      return;
    }
    this.game = started;
    this.broadcast({ kind: 'snapshot', state: this.game, events: [] });
  }

  private startLoop(): void {
    if (this.loop !== null) {
      return;
    }
    this.lastTickMs = Date.now();
    this.accumulator = 0;
    this.loop = setInterval(() => this.tick(), SNAPSHOT_INTERVAL_MS);
  }

  private stopLoop(): void {
    if (this.loop !== null) {
      clearInterval(this.loop);
      this.loop = null;
    }
  }

  private tick(): void {
    try {
      this.simulateAndBroadcast();
    } catch {
      // The loop belongs to two people. A socket that fails while being written
      // to is one player's problem, and letting it throw out of the interval
      // would take the whole table down with it — including the player whose
      // connection is fine. The close event frees the seat either way.
    }
  }

  /**
   * Simulate what has passed since the last tick, then say what the court looks
   * like.
   *
   * Every tick is a tick of a real game: the loop runs only while both paddles
   * have somebody behind them, because a rally against an unattended paddle
   * would run the score up on a player who is not there — and a table with one
   * player at it has nothing to say thirty times a second. The one court that
   * player does need is sent by `seat` and by `vacate`.
   */
  private simulateAndBroadcast(): void {
    const now = Date.now();
    const elapsed = Math.min(now - this.lastTickMs, MAX_FRAME_MS);
    this.lastTickMs = now;

    const events: GameEvent[] = [];
    this.accumulator = Math.min(this.accumulator + elapsed, MAX_FRAME_MS);
    while (this.accumulator >= FIXED_DT_MS) {
      this.accumulator -= FIXED_DT_MS;
      const result = step(
        this.game,
        FIXED_DT_MS,
        this.inputs.get('left') ?? NO_INPUT,
        this.inputs.get('right') ?? NO_INPUT,
      );
      this.game = result.state;
      events.push(...result.events);
    }

    this.broadcast({ kind: 'snapshot', state: this.game, events });
  }

  /**
   * Note that this socket is still there.
   *
   * A stamp rather than a timer per socket: the check below is one timer set for
   * whichever seat falls silent first, so a message thirty times a second costs
   * a map write and nothing else. The seat is confirmed first because a socket
   * whose seat has been handed on — freed by an error, taken by the next arrival
   * — must not be able to hold somebody else's deadline open.
   */
  private markAlive(slot: Slot, socket: WebSocket): void {
    if (this.socketAt(slot) !== socket) {
      return;
    }
    this.heardMs.set(slot, Date.now());
  }

  /**
   * When this seat was last heard from, out of everything that could know.
   *
   * Three sources, because no one of them survives everything. The map is what
   * a real message wrote and is gone the moment the object is evicted. The
   * runtime's auto-response timestamp is what the heartbeat wrote *without*
   * waking the object, and is the only sign of life an evicted table has — but
   * it is `null` until the first beat lands. And the attachment says when the
   * socket sat down, which is the floor under both: a player seated a second
   * before an alarm fires has been heard from, and neither of the other two can
   * say so. The most recent of the three is the answer.
   */
  private lastHeardMs(slot: Slot, socket: WebSocket): number {
    const remembered = this.heardMs.get(slot) ?? 0;
    const answered = this.state.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? 0;
    return Math.max(remembered, answered, seatedMs(socket));
  }

  /**
   * Set one deadline, for whichever seat falls silent first.
   *
   * An alarm rather than a timer, and that is the whole difference hibernation
   * makes here: a pending `setTimeout` is one of the things that keeps a Durable
   * Object resident, so the timer that existed to stop an abandoned table being
   * billed was itself holding every waiting table open. An alarm is kept by the
   * runtime, survives the object being evicted, and brings it back only when the
   * deadline actually arrives.
   *
   * One deadline for the table rather than one per socket, and never pushed back
   * while a player is talking: a stamp moved forward simply makes this fire
   * early, find nobody silent, and set itself again. Nothing is armed when
   * nobody is seated.
   */
  private scheduleSilenceCheck(): void {
    let earliest: number | null = null;
    for (const slot of SLOTS) {
      const socket = this.socketAt(slot);
      if (socket === undefined) {
        continue;
      }
      const deadline = this.lastHeardMs(slot, socket) + this.livenessTimeoutMs;
      if (earliest === null || deadline < earliest) {
        earliest = deadline;
      }
    }
    // Not awaited: `fetch` answers a handshake synchronously, and a seat is
    // taken inside it. `waitUntil` is what keeps the write attached to this
    // invocation rather than leaving a promise nobody is holding.
    this.state.waitUntil(
      earliest === null
        ? this.state.storage.deleteAlarm()
        : this.state.storage.setAlarm(earliest),
    );
  }

  /**
   * Take back the seat of anybody who has not been heard from in the timeout.
   *
   * The seat is freed *and* the socket closed here, rather than closing and
   * waiting for the close to do it: a connection whose other end has gone may
   * never deliver one, which is the whole reason this deadline exists. In that
   * order, because a socket that has begun closing no longer counts as holding
   * the paddle — closing first would leave `vacate` with nothing it recognised.
   * `vacate` ignores a seat that is not this socket's, so the close that does
   * arrive later costs nothing.
   *
   * This does not stop somebody who means it. A script that holds a socket open
   * and answers the heartbeat keeps its table, and the rate limit at the door is
   * what caps how fast it can open more. What this frees is the abandoned table
   * — a killed tab, a closed laptop — which is the common case.
   */
  private dropSilent(): void {
    const now = Date.now();
    for (const slot of SLOTS) {
      const socket = this.socketAt(slot);
      if (socket === undefined) {
        continue;
      }
      if (now - this.lastHeardMs(slot, socket) < this.livenessTimeoutMs) {
        continue;
      }
      this.vacate(slot, socket);
      hangUp(socket);
    }
    this.scheduleSilenceCheck();
  }

  /**
   * The last player has gone: start the clock on throwing the game away.
   *
   * This timer is the only thing that *deliberately* discards a game. It does
   * not need a belt-and-braces check on the way back in: an object evicted while
   * nobody was here loses the game with it — the table keeps nothing in storage
   * — so a re-created one is a fresh game whether the timer ran or not.
   *
   * Still a `setTimeout` where the liveness deadline became an alarm, and on
   * purpose. A pending timer is what keeps this object resident, and an empty
   * table is exactly where being resident is worth the minute it costs: it is
   * what lets a player who dropped out come straight back to the game they were
   * in. There is only one alarm per object in any case, and the liveness
   * deadline — which has sockets to answer for — is the one that needs it.
   */
  private startIdleTimer(): void {
    this.cancelIdleTimer();
    this.idle = setTimeout(() => {
      this.idle = null;
      this.game = createState(Date.now() | 0);
    }, this.idleTimeoutMs);
  }

  private cancelIdleTimer(): void {
    if (this.idle !== null) {
      clearTimeout(this.idle);
      this.idle = null;
    }
  }

  private tell(slot: Slot, message: ServerMessage): void {
    const socket = this.socketAt(slot);
    if (socket !== undefined) {
      send(socket, message);
    }
  }

  private broadcast(message: ServerMessage): void {
    for (const slot of SLOTS) {
      this.tell(slot, message);
    }
  }
}

function other(slot: Slot): Slot {
  return slot === 'left' ? 'right' : 'left';
}

/**
 * Say something to one browser.
 *
 * A socket that has gone away between the broadcast starting and reaching it
 * throws, and one player's dropped connection is not a reason to stop the other
 * player's game: the close event is already on its way and will free the seat.
 * The state is checked first because a browser that has already gone is the
 * common case, not the exceptional one — a player closes their tab — and a
 * caught throw per broadcast is a worse way to find out.
 */
function send(socket: WebSocket, message: ServerMessage): void {
  if (socket.readyState !== WebSocket.READY_STATE_OPEN) {
    return;
  }
  try {
    socket.send(JSON.stringify(message));
  } catch {
    // Nothing to do: the seat is freed by the close that follows.
  }
}

/**
 * Hang up on a socket that has stopped answering.
 *
 * Guarded the way `send` is and for the same reason: the browser at the other
 * end has, by construction, gone, and a close that throws on the way out must
 * not take the rest of the check — or the other player's game — down with it.
 */
function hangUp(socket: WebSocket): void {
  try {
    socket.close(SILENT_CLOSE_CODE, 'no sign of life');
  } catch {
    // Already gone. The seat is taken back either way.
  }
}

/**
 * The table id in `/table/<id>`, or `null` if there is not one.
 *
 * `decodeURIComponent` throws on a half-written escape — `/table/%` is a path a
 * browser will happily send — and an id that arrives broken is not an id.
 */
function readTableId(pathname: string): string | null {
  const raw = pathname.slice(TABLE_PATH.length);
  try {
    return normaliseTableId(decodeURIComponent(raw));
  } catch {
    return null;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Something for a health check to ask, so a test harness can wait for the
    // table server to be up without opening a game socket to do it.
    if (url.pathname === '/health') {
      return new Response('ok');
    }

    if (!url.pathname.startsWith(TABLE_PATH)) {
      return new Response('not found', { status: 404 });
    }

    const tableId = readTableId(url.pathname);
    if (tableId === null) {
      return new Response('a table needs an id', { status: 400 });
    }

    // Both refusals happen here, and *here* is the whole point of them:
    // `env.TABLE.get(...)` creates the Durable Object, and an object that has
    // been created is resident and duration-billed for as long as somebody
    // holds a socket to it. A refusal only costs nothing while the table has
    // not been addressed yet.
    if (!originAllowed(request.headers.get('Origin'), env.ALLOWED_ORIGINS)) {
      return new Response('a table is opened from the game, not from here', { status: 403 });
    }
    if (!(await withinRate(env.LIMITER, callerAddress(request)))) {
      return new Response('too many tables from here just now', { status: 429 });
    }

    return env.TABLE.get(env.TABLE.idFromName(tableId)).fetch(request);
  },
};
