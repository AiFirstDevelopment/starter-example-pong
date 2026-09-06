import { expect, test } from '@playwright/test';

import { courtImage } from './support/pong';
import {
  CONVERGE_MS,
  closeTables,
  enterAt,
  expectPlaying,
  freshTableId,
  joinTable,
  labels,
  prepareTablePage,
  statusOf,
} from './support/table';

/**
 * The two screens a player used to be stuck on.
 *
 * A game that is full and a connection that has gone both leave a page with
 * nothing on it and nowhere to go — and now that there is no field to retype an
 * id into, the only escape left was the reload button. Which is worse than it
 * sounds: the address bar still names the game, so a reload walks straight back
 * into the same dead end.
 *
 * They are not the same dead end, and they do not get the same way out. What the
 * refused player wanted was a game, so they are given one of their own, ready to
 * send (AC4). A lost connection says nothing about any particular game, so it
 * goes back to the question (AC5).
 *
 * Real time against a real `wrangler dev`, like every other table test here.
 */

test.afterEach(closeTables);

test('AC4: a full game offers the player one of their own, and it is a game they can share', async ({
  browser,
}) => {
  const table = freshTableId('full-house');
  const first = await joinTable(browser, table);
  const second = await joinTable(browser, table);
  await expectPlaying(first.page);
  await expectPlaying(second.page);

  const third = await joinTable(browser, table);
  await expect
    .poll(() => statusOf(third.page), { timeout: CONVERGE_MS })
    .toBe('This game already has two players.');

  // Told, and offered a way on rather than left there.
  const offered = third.page.locator('#recover-action');
  await expect(offered).toBeVisible();
  await expect(offered).toHaveText('Start a game of your own');

  await offered.click();

  // A game of their own: waiting, with a link on screen — and it is a different
  // game from the one that was full.
  await expect(third.page.locator('#invite')).toBeVisible({ timeout: CONVERGE_MS });
  const link = (await third.page.locator('#invite-url').textContent()) ?? '';
  expect(new URL(link).searchParams.get('table')).not.toBe(table);
  await expect
    .poll(() => statusOf(third.page), { timeout: CONVERGE_MS })
    .toContain('Waiting for another player');
  // The way out goes with the dead end it was for.
  await expect(third.page.locator('#recover')).toBeHidden();
  // And the address bar names the new game, so a reload comes back to it rather
  // than to the full one this player was turned away from.
  expect(third.page.url()).toBe(link);

  // "A game the player can share" is not a claim about the screen: somebody
  // opens the link, and the two of them are seated opposite each other.
  const friend = await prepareTablePage(browser);
  await enterAt(friend, link);
  await expect.poll(() => labels(third.page), { timeout: CONVERGE_MS }).toEqual({
    left: 'You',
    right: 'Opponent',
  });
  await expect.poll(() => labels(friend.page), { timeout: CONVERGE_MS }).toEqual({
    left: 'Opponent',
    right: 'You',
  });
  await expect.poll(() => statusOf(third.page), { timeout: CONVERGE_MS }).toBe('');

  // None of which the two already playing ever heard about.
  expect(await statusOf(first.page)).toBe('');
  expect(await statusOf(second.page)).toBe('');
});

test('AC5: a lost connection offers the way back to the chooser, and the game there runs', async ({
  browser,
}) => {
  // Every socket this page opens fails the way an unreachable server fails: an
  // error and then a close, with nothing said about why. That is the case the
  // page calls `lost`, and the one a player cannot tell apart from bad luck.
  const stranded = await prepareTablePage(browser, { blockSockets: true });
  const table = freshTableId('cut-off');
  await enterAt(stranded, `/?table=${encodeURIComponent(table)}`);

  await expect
    .poll(() => statusOf(stranded.page), { timeout: CONVERGE_MS })
    .toBe('Lost the connection to the game.');

  const offered = stranded.page.locator('#recover-action');
  await expect(offered).toBeVisible();
  await expect(offered).toHaveText('Start again');

  await offered.click();

  // Back at the question, with both games on offer again.
  await expect(stranded.page.locator('#choose')).toBeVisible();
  await expect(stranded.page.locator('#status')).toHaveText(
    'Choose single player, or play with a friend',
  );
  await expect(stranded.page.locator('#recover')).toBeHidden();
  // And the address bar no longer names the game that was lost: a reload — which
  // on a phone is what a backgrounded tab does by itself — comes back here
  // rather than to the dead screen.
  expect(new URL(stranded.page.url()).search).toBe('');

  // The teardown is real, which is the whole of the difference between this and
  // a form unhidden over a running game: the frame loop was stopped and the
  // latch that says a game is running was cleared, so the game chosen next
  // actually starts. The proof is a moving ball — on a page that a moment ago
  // was drawing somebody else's court, and would have gone on drawing it.
  //
  // The court rather than the score: a rally against a paddle parked in the
  // middle can last a while, and how long is a property of the rally rather
  // than of anything under test.
  await stranded.page.locator('#play-single').click();
  await expect(stranded.page.locator('#status')).toHaveText('Press any key to start');
  const still = await courtImage(stranded.page);
  await stranded.page.keyboard.press('Space');
  await expect.poll(() => courtImage(stranded.page), { timeout: CONVERGE_MS }).not.toBe(still);
});
