/**
 * Who may drive a paddle.
 *
 * The same question `rematch.test.ts` asks about starting a game, asked about
 * the thing a player does thirty times a second. A seat is freed by a close *or
 * an error*, and an errored socket may still be able to speak — which is the one
 * arrangement a browser cannot produce and the pair here can: a socket whose
 * paddle somebody else now holds, still talking.
 *
 * Unguarded, that socket steers the new occupant's paddle for as long as its
 * connection survives. Delete the seat check in `Table.setInput` and the
 * assertion below goes red: the paddle moves for a hand that is not on it.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createState } from '../../src/game/state';
import { Table, type Env } from '../table';
import { FakeSocket, installWorkersRuntime, messages, openSocket } from './support/workers';

/** Long enough for the loop to tick many times over. */
const RALLY_MS = 500;

/** Where a paddle stands before anybody has asked it to move. */
const CENTRED = createState(1).playerY;

let runtime: ReturnType<typeof installWorkersRuntime>;

beforeEach(() => {
  runtime = installWorkersRuntime();
  // The loop, and the deadlines around it, are all this test's to advance.
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  runtime.restore();
});

function emptyTable(): Table {
  const env = { TABLE: undefined as unknown as DurableObjectNamespace } satisfies Env;
  return new Table(runtime.state, env);
}

/** Ask for a paddle to be driven upwards, as a browser holding a key does. */
function pressUp(socket: FakeSocket): void {
  socket.send(JSON.stringify({ kind: 'input', input: { up: true, down: false, targetY: null } }));
}

/** Where the left paddle stood in the last court this end was sent. */
function leftPaddleIn(socket: FakeSocket): number {
  const courts = messages(socket).filter((message) => message['kind'] === 'snapshot');
  const last = courts[courts.length - 1];
  if (last === undefined) {
    throw new Error('this end has not been sent a court');
  }
  return (last['state'] as { playerY: number }).playerY;
}

describe('Table and a socket that no longer holds the seat it is asking about', () => {
  it('AC8: leaves the new occupant’s paddle where it was', () => {
    const table = emptyTable();

    // Somebody takes the left paddle, and their connection breaks the only way
    // a seat is freed while the browser end can still speak.
    const gone = openSocket(table);
    gone.peer.fail();

    // The paddle goes to the next arrival, and a second player fills the table
    // so the loop runs and the court is broadcast.
    const seated = openSocket(table);
    const opponent = openSocket(table);
    expect(messages(seated)[0]?.['slot']).toBe('left');
    expect(messages(opponent)[0]?.['slot']).toBe('right');

    // The socket that used to hold the left paddle asks for it to be driven,
    // over and over, for the whole of a rally. Its own hand is nowhere near it.
    for (let elapsed = 0; elapsed < RALLY_MS; elapsed += 50) {
      pressUp(gone);
      vi.advanceTimersByTime(50);
    }

    // The paddle is exactly where the player holding it left it: they asked for
    // nothing, so nothing was asked for.
    expect(leftPaddleIn(seated)).toBe(CENTRED);
    expect(leftPaddleIn(opponent)).toBe(CENTRED);
  });

  it('drives the paddle for the socket that does hold the seat', () => {
    // The other half of the check, so a `setInput` that ignored *everybody*
    // would fail here rather than passing the test above for the wrong reason.
    const table = emptyTable();
    const seated = openSocket(table);
    // The second paddle, so the loop runs and there are courts to read.
    openSocket(table);

    for (let elapsed = 0; elapsed < RALLY_MS; elapsed += 50) {
      pressUp(seated);
      vi.advanceTimersByTime(50);
    }

    expect(leftPaddleIn(seated)).toBeLessThan(CENTRED);
  });
});
