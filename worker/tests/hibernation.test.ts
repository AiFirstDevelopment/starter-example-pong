/**
 * A table that costs nothing while it waits.
 *
 * "The object was evicted" is not observable from outside it, and a test that
 * timed how long a local runtime took to evict one would be measuring that
 * runtime's policy rather than this code. So AC6 is asserted through the API the
 * eviction depends on: the socket is accepted with `state.acceptWebSocket` and
 * carries its seat as a tag, the heartbeat is answered by the runtime's own
 * auto-response without the object's message handler running, and the deadline
 * that used to be a `setTimeout` — a pending timer being one of the things that
 * keeps an object resident — is an alarm.
 *
 * The two AC7 cases go further and evict the object outright: a second `Table`
 * over the same state is exactly what the runtime brings back, holding none of
 * the first one's fields. Liveness has to survive that, in both directions — the
 * silent socket loses its seat, the beating one keeps it — and neither is
 * something the behavioural suite can arrange.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { HEARTBEAT_FRAME, HEARTBEAT_REPLY, SILENT_CLOSE_CODE } from '../../src/net/protocol';
import { Table, type Env } from '../table';
import {
  FakeSocket,
  installWorkersRuntime,
  messages,
  openSocket,
  runtimeOwns,
} from './support/workers';

/** Short enough to advance past, long enough to sit either side of. */
const TIMEOUT_MS = 1000;

/** What the browser's end is told when the table hangs up for silence. */
const HUNG_UP = `${SILENT_CLOSE_CODE}:no sign of life`;

let runtime: ReturnType<typeof installWorkersRuntime>;

beforeEach(() => {
  runtime = installWorkersRuntime();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  runtime.restore();
});

const env = {
  TABLE: undefined as unknown as DurableObjectNamespace,
  LIVENESS_TIMEOUT_MS: String(TIMEOUT_MS),
} satisfies Env;

function emptyTable(): Table {
  return new Table(runtime.state, env);
}

/**
 * What the runtime brings back after evicting this table.
 *
 * A new object over the same state, with none of the old one's fields: the
 * seats, the attachments, the auto-response timestamps and the alarm are the
 * runtime's, and everything the table kept in memory is gone.
 */
function evicted(): Table {
  const revived = emptyTable();
  runtimeOwns(revived);
  return revived;
}

/** The state, as the pieces of it a hibernating table uses. */
function state(): {
  getWebSockets: (tag?: string) => FakeSocket[];
  getTags: (socket: FakeSocket) => string[];
  getWebSocketAutoResponse: () => { request: string; response: string } | null;
  getWebSocketAutoResponseTimestamp: (socket: FakeSocket) => Date | null;
  storage: { getAlarm: () => Promise<number | null> };
} {
  return runtime.state as unknown as ReturnType<typeof state>;
}

/** Say the one thing a browser with nothing to report still says. */
function beat(socket: FakeSocket): void {
  socket.send(HEARTBEAT_FRAME);
}

/** The kinds of message this end has been told about, in order. */
function kinds(socket: FakeSocket): string[] {
  return messages(socket).map((message) => String(message['kind']));
}

describe('a table that waits without being held resident', () => {
  it('AC6: accepts the socket for hibernation, with its seat as the tag', () => {
    const table = emptyTable();
    const waiting = openSocket(table);

    // The seat is on the socket, in the runtime — which is the whole point.
    // Kept in a field it would not survive the object being evicted, and the
    // player waiting alone would come back to a table that had forgotten them.
    const seated = state().getWebSockets('left');
    expect(seated).toEqual([waiting.peer]);
    expect(state().getTags(waiting.peer)).toEqual(['left']);
    // And the other paddle is nobody's yet.
    expect(state().getWebSockets('right')).toEqual([]);
  });

  it('AC6: has the runtime answer the heartbeat, without waking the object', () => {
    const table = emptyTable();
    const waiting = openSocket(table);
    const handled = vi.spyOn(table, 'webSocketMessage');

    expect(state().getWebSocketAutoResponse()).toMatchObject({
      request: HEARTBEAT_FRAME,
      response: HEARTBEAT_REPLY,
    });

    for (let i = 0; i < 5; i += 1) {
      vi.advanceTimersByTime(TIMEOUT_MS / 4);
      beat(waiting);
    }

    // Five beats, answered five times, and the object never ran: this is the
    // saving. A beat that reached `webSocketMessage` would wake the table once
    // a second per socket, which is the same as never hibernating at all.
    expect(handled).not.toHaveBeenCalled();
    expect(waiting.answered).toEqual(new Array<string>(5).fill(HEARTBEAT_REPLY));
    // And nothing the runtime answered was mistaken for something the table
    // said: the browser has had a welcome, an opponent and one court, no more.
    expect(kinds(waiting)).toEqual(['welcome', 'opponent', 'snapshot']);
  });

  it('AC6: knows when the socket was last heard from, and keeps the deadline in an alarm', async () => {
    const table = emptyTable();
    const waiting = openSocket(table);

    // Nothing has been answered yet, so the only thing that says this socket is
    // alive is the moment it sat down — which is why it carries one.
    expect(state().getWebSocketAutoResponseTimestamp(waiting.peer)).toBeNull();
    expect(await state().storage.getAlarm()).toBe(Date.now() + TIMEOUT_MS);

    vi.advanceTimersByTime(TIMEOUT_MS / 2);
    beat(waiting);

    // The runtime kept the time of the beat it answered on the table's behalf.
    // Without that, a table brought back by its alarm would have no evidence
    // that a player who has been beating all along is still there.
    expect(state().getWebSocketAutoResponseTimestamp(waiting.peer)?.getTime()).toBe(Date.now());
  });

  it('AC7: takes back the seat of a socket that fell silent, on an object that was evicted', () => {
    const table = emptyTable();
    const quiet = openSocket(table);
    expect(messages(quiet)[0]?.['slot']).toBe('left');

    // Nobody is behind this socket, so nothing wakes the table: it is evicted,
    // and the alarm is the only thing left that knows about the deadline.
    const revived = evicted();
    expect(revived).not.toBe(table);

    vi.advanceTimersByTime(TIMEOUT_MS);

    // Hung up on by an object that never saw this player arrive.
    expect(quiet.closes).toEqual([HUNG_UP]);
    const arriving = openSocket(revived);
    expect(messages(arriving)[0]?.['slot']).toBe('left');
  });

  it('AC7: does not take the seat of somebody who arrived while the object was away', () => {
    /*
     * One deadline serves the whole table, so the alarm fires on the earliest of
     * the seats — and the other player may have sat down a moment before it. On
     * an object that was evicted in between there is no memory of them arriving,
     * and a browser that has not yet had cause to beat has no timestamp either.
     * What is left is the moment the socket was seated, carried on the socket.
     * Without it this alarm evicts a player who has been at the table for a
     * tenth of its timeout.
     */
    const table = emptyTable();
    const quiet = openSocket(table);

    vi.advanceTimersByTime(TIMEOUT_MS * 0.9);
    const arrived = openSocket(table);
    expect(messages(arrived)[0]?.['slot']).toBe('right');

    evicted();
    vi.advanceTimersByTime(TIMEOUT_MS * 0.1);

    // The silent one goes, on its own deadline.
    expect(quiet.closes).toEqual([HUNG_UP]);
    // The one who has just sat down stays, and is still holding their paddle.
    expect(arrived.closes).toEqual([]);
    expect(kinds(arrived)).toContain('welcome');
  });

  it('AC7: leaves the seat of a socket that beat while the object was away', () => {
    const table = emptyTable();
    const beating = openSocket(table);

    // Beats and evictions interleaved: the table is brought back by its own
    // alarm, finds the runtime's timestamp fresher than the deadline it was
    // woken for, and goes away again. Four times, over four timeouts.
    let current = table;
    for (let i = 0; i < 8; i += 1) {
      vi.advanceTimersByTime(TIMEOUT_MS / 2);
      beat(beating);
      current = evicted();
    }

    expect(beating.closes).toEqual([]);
    expect(kinds(beating)).toEqual(['welcome', 'opponent', 'snapshot']);
    // The strongest reading of "still seated": the paddle is still theirs, so
    // the next arrival is given the other one.
    const arriving = openSocket(current);
    expect(messages(arriving)[0]?.['slot']).toBe('right');
  });
});
