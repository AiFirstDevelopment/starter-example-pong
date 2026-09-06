import { expect, test } from '@playwright/test';

import {
  courtImage,
  installClock,
  recordSound,
  runFrames,
  score,
  sounds,
} from './support/pong';
import {
  CONVERGE_MS,
  freshTableId,
  installSocketShim,
  socketAttempts,
  statusOf,
} from './support/table';

/**
 * The choice at the door, and the promise that came with it: single player is
 * still the game it was, and it does not need the table server to exist.
 */

test.beforeEach(async ({ page }) => {
  await installClock(page);
  await recordSound(page);
});

test('AC1: the page offers both games and starts neither on its own', async ({ page }) => {
  await page.goto('/');

  const chooser = page.locator('#choose');
  await expect(chooser).toBeVisible();
  await expect(page.locator('#play-single')).toBeVisible();
  await expect(page.locator('#create-table')).toBeVisible();
  await expect(page.locator('#status')).toHaveText(
    'Choose single player, or play with a friend',
  );

  // Exactly two, and nothing to type. The field and its Join button are not
  // hidden, they are gone: a table id is plumbing, and the question it asked
  // was one a player has no way of answering (AC1).
  await expect(chooser.locator('button')).toHaveCount(2);
  await expect(chooser.locator('input')).toHaveCount(0);
  await expect(page.locator('input')).toHaveCount(0);

  // Neither game is entered by default. A key press, a click on the court —
  // everything that starts the one-player game once it has been chosen — leaves
  // the court exactly as it was drawn.
  const still = await courtImage(page);
  await page.keyboard.press('Space');
  await page.mouse.click(400, 200);
  await runFrames(page, 120);

  expect(await courtImage(page)).toBe(still);
  expect(await sounds(page)).toEqual([]);
  expect(await score(page)).toEqual({ player: '0', cpu: '0' });
});

test('AC1: choosing single player starts the game the page has always played', async ({
  page,
}) => {
  await page.goto('/?');

  await page.locator('#play-single').click();

  await expect(page.locator('#choose')).toBeHidden();
  await expect(page.locator('#status')).toHaveText('Press any key to start');

  await page.keyboard.press('Space');
  await runFrames(page, 40);

  // Serving and rallying, with the computer still on the other paddle.
  await expect(page.locator('#cpu-label')).toHaveText('Computer');
  const moving = await courtImage(page);
  await runFrames(page, 10);
  expect(await courtImage(page)).not.toBe(moving);
});

/*
 * The two tests that stood here — an id typed into the field joins that table,
 * and an empty one starts nothing — went with the field itself: they were the
 * tests of the typed-id path, which is the one shrinkage
 * `two-buttons-and-hibernation` AC10 permits. The two below are what they
 * become at the surface that survived them. A link is now the only way to
 * somebody else's game, so it is the link that has to go straight in, and the
 * link that has to fall back to the question when it names nothing usable.
 */

test('AC1: a link to a game goes straight into it, rather than asking first', async ({ page }) => {
  const table = freshTableId('by-link');
  await installSocketShim(page);
  await page.goto(`/?table=${table}`);

  // A choice already made: the question is never put, and the page is at the
  // game the link named rather than at the one it might have offered.
  await expect(page.locator('#choose')).toBeHidden();
  await expect
    .poll(() => statusOf(page), { timeout: CONVERGE_MS })
    .toContain('Waiting for another player');
  expect(await socketAttempts(page)).toBe(1);
});

test('AC1: a URL naming no usable game asks the question rather than joining one', async ({
  page,
}) => {
  // What a link mangled in transit looks like: the parameter is there and the
  // id is not. There is no field to retype it into any more, so the page has to
  // land somewhere a player can act — which is the question.
  await installSocketShim(page);
  await page.goto('/?table=');

  await expect(page.locator('#choose')).toBeVisible();
  await expect(page.locator('#status')).toHaveText(
    'Choose single player, or play with a friend',
  );
  // And nothing was opened on the strength of it: an empty id is not a table,
  // and a table addressed is a Durable Object created.
  expect(await socketAttempts(page)).toBe(0);
});

test('AC9: single player plays to a point with the table server unreachable', async ({
  page,
}) => {
  // Every socket the page could open is refused before it leaves the browser.
  await installSocketShim(page, { blockSockets: true });
  await page.goto('/');

  await expect(page.locator('#choose')).toBeVisible();
  await page.locator('#play-single').click();
  await page.keyboard.press('Space');

  // The clock is frozen at a fixed instant, so the seed this page takes from it
  // is the same on every run and so is the rally that follows.
  for (let chunk = 0; chunk < 30; chunk += 1) {
    const running = await score(page);
    if (running.cpu !== '0' || running.player !== '0') {
      break;
    }
    await runFrames(page, 60);
  }

  const scored = await score(page);
  expect(Number(scored.player) + Number(scored.cpu)).toBeGreaterThan(0);
  expect((await sounds(page)).length).toBeGreaterThan(0);

  // And it never asked the table server for anything: single player is not
  // merely tolerant of a missing server, it does not have one.
  expect(await socketAttempts(page)).toBe(0);
});
