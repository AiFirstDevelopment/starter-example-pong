/**
 * The line under the court: the start prompt, or who won.
 *
 * It is a pure function of the state so both endings can be checked. Only one
 * of them is reachable in a behavioural test — a player win takes eleven points
 * of rallying — and an unannounced win is exactly the kind of thing that would
 * otherwise ship unnoticed.
 */

import type { GameState } from './game/state';
import type { Slot } from './net/protocol';
import type { Session } from './session';

/**
 * What the player is asked to do, which is not the same on every device.
 *
 * A phone has no keys, and a page that opens by asking for one is asking for
 * the single thing the player cannot do (AC3). What they can do is touch the
 * court, which is what starts the game there. `touch` is the only thing that
 * differs, so it is the only thing passed in: the caller knows what kind of
 * device this is and this module stays a pure function of what it is told.
 */
function startGesture(touch: boolean): string {
  return touch ? 'Touch the court' : 'Press any key';
}

export function statusText(state: GameState, touch: boolean): string {
  if (state.phase === 'idle') {
    return `${startGesture(touch)} to start`;
  }
  if (state.phase === 'game-over') {
    const winner = state.winner === 'player' ? 'You win!' : 'Computer wins!';
    return `${winner} ${startGesture(touch)} to play again`;
  }
  return '';
}

/** Which paddle this player was given, said out loud. */
function sideLine(slot: Slot | null): string {
  if (slot === null) {
    return '';
  }
  return `You have the ${slot} paddle. `;
}

/** Who won, from this player's side of the court. */
function winnerLine(state: GameState, slot: Slot | null): string {
  const wonBy: Slot = state.winner === 'player' ? 'left' : 'right';
  return wonBy === slot ? 'You win!' : 'Your opponent wins!';
}

/**
 * The line under the court while playing at a table.
 *
 * Everything a table can say that a single-player game cannot: who has which
 * paddle, that nobody else is here yet, that the game was already taken, that
 * the other player has gone. It is a pure function of the state and the session
 * for the same reason `statusText` is — most of these are reached only by two
 * browsers doing something to each other, and an unannounced one would ship.
 *
 * **The table id is not in any of them.** It is still there, in the session and
 * in the middle of the link the waiting player is shown, because a rendezvous
 * needs a name — but it is plumbing, and a player who cannot type it anywhere
 * has no use for being told it (AC1). What replaces it is the link itself,
 * which is the only form of the id a player can do anything with.
 */
export function tableStatusText(state: GameState, session: Session): string {
  switch (session.connection) {
    case 'connecting':
      return 'Joining the game…';
    case 'waiting':
      return `${sideLine(session.slot)}Waiting for another player.`;
    case 'opponent-left':
      return 'Your opponent left. Waiting for another player.';
    case 'refused':
      // Full, and the way on is the control beside this line rather than
      // another id to try: there is nothing left to type (AC4).
      return 'This game already has two players.';
    case 'lost':
      return 'Lost the connection to the game.';
    case 'playing':
      return state.phase === 'game-over' ? winnerLine(state, session.slot) : '';
    default:
      return '';
  }
}

/** The line under the court, whichever game is being played — or none yet. */
export function sessionStatusText(
  state: GameState,
  session: Session,
  touch: boolean,
): string {
  if (session.mode === 'choosing') {
    return 'Choose single player, or play with a friend';
  }
  if (session.mode === 'table') {
    return tableStatusText(state, session);
  }
  return statusText(state, touch);
}
