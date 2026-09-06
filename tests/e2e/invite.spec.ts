import { expect, test } from '@playwright/test';

import { computedStyle } from './support/pong';
import {
  CONVERGE_MS,
  closeTables,
  enterAt,
  expectAgreedScore,
  labels,
  prepareTablePage,
  statusOf,
  parkPaddleAtTop,
  type TablePage,
} from './support/table';

/**
 * Sending somebody a table.
 *
 * The whole of this work item's second half is one thing a player does: make a
 * table without agreeing anything with anybody, and get the way in to it into
 * somebody else's hands. So these run against a real `wrangler dev` with two
 * browsers, and the second one opens exactly the string the first one put on
 * screen — not one the test rebuilt from its parts, which would assert that the
 * test can construct a URL rather than that the page handed over a usable one.
 *
 * Real time, not the frozen clock: a server and two browsers cannot share one.
 */

test.afterEach(closeTables);

/** Make a table in this browser, and hand back the link the page offers. */
async function createTable(seat: TablePage): Promise<string> {
  await enterAt(seat, '/');

  await expect(seat.page.locator('#create-table')).toBeVisible();
  await seat.page.locator('#create-table').click();

  // Visible only once the table has said this player is waiting at it, which is
  // the moment the link means anything.
  await expect(seat.page.locator('#invite')).toBeVisible({ timeout: CONVERGE_MS });
  const link = (await seat.page.locator('#invite-url').textContent()) ?? '';
  expect(link).not.toBe('');
  return link;
}

/**
 * The table id this page is at, taken out of the link it is offering.
 *
 * Out of the link because that is the only place a player ever meets it now:
 * the line under the court used to name the table and no longer does, since a
 * player who cannot type an id anywhere has no use for being told one
 * (`two-buttons-and-hibernation` AC1).
 */
function tableIn(link: string): string {
  const named = new URL(link).searchParams.get('table');
  if (named === null || named === '') {
    throw new Error(`the link does not name a table: ${link}`);
  }
  return named;
}

test('AC5: a table can be started without typing anything, and the page shows the way in', async ({
  browser,
}) => {
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  // At a table, with a paddle, waiting — the chooser is behind them.
  await expect(host.page.locator('#choose')).toBeHidden();
  expect(await statusOf(host.page)).toContain('Waiting for another player');

  // And the URL on screen is the way in to a table, not merely a URL — the
  // address bar names the same one, and `AC8` below opens it in a second
  // browser and lands at this player's game.
  expect(tableIn(link)).not.toBe('');
  expect(host.page.url()).toBe(link);

  // Nothing was typed to get here, and there was nothing to type into: the
  // field and its Join button are gone (AC1).
  await expect(host.page.locator('input')).toHaveCount(0);

  await host.close();
});

test('AC6: the id the page mints is a sayable one', async ({ browser }) => {
  // The corpus and the size of the space are unit-tested against
  // `generateTableId` itself. What this adds is that the button is wired to that
  // generator rather than to something easier: an id off the clock, or a
  // counter, would sail through every assertion in this file but this one.
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  expect(tableIn(link)).toMatch(/^[a-z]+-[a-z]+-\d{3}$/);

  await host.close();
});

test('a reload comes back to the table that was created, not to the chooser', async ({
  browser,
}) => {
  /*
   * Not an acceptance criterion — added in adjudication, because the behaviour
   * lens found the loss and nothing in the plan was watching for it.
   *
   * A minted id that lives only in the page's DOM is gone the moment the page
   * reloads, and the feature asks the player to leave the browser to send the
   * link, which is when a phone reloads a backgrounded tab. The player comes
   * back to the chooser, presses the same button, and is now waiting at a
   * different table from the friend they sent the first link to — with neither
   * page saying anything is wrong.
   *
   * The fix is that the address bar names the table, the way it already does
   * for the player who arrived on a link. Both halves are asserted: the URL is
   * the one on screen, and a real reload lands back at the same table.
   */
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  // The address bar is the link, so there is something for a reload to use.
  expect(host.page.url()).toBe(link);

  await host.page.reload();

  // Back at the same table rather than back at the question. The seat is
  // retaken by the new socket — the old one went with the old page — so this is
  // the arrival path a link already uses, not a resumption of anything. The
  // link is what says it is the *same* table: the line under the court no
  // longer names one, and this one is character for character the first.
  await expect
    .poll(() => statusOf(host.page), { timeout: CONVERGE_MS })
    .toBe('You have the left paddle. Waiting for another player.');
  await expect(host.page.locator('#choose')).toBeHidden();
  await expect(host.page.locator('#invite-url')).toHaveText(link);

  await host.close();
});

test('AC7: the link is on screen, selectable, and has a control beside it', async ({
  browser,
}) => {
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  // The whole URL, not the id: something the person receiving it can open.
  expect(link).toMatch(/^https?:\/\/[^/]+\/\?table=/);

  // Selectable, because copying it by hand is the last thing that still works
  // when everything else about copying does not (AC10).
  expect(await computedStyle(host.page, '#invite-url', 'user-select')).not.toBe('none');
  await expect(host.page.locator('#invite-share')).toBeVisible();

  await host.close();
});

test('AC8: opening the link in a second browser joins the same table', async ({ browser }) => {
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  const guest = await prepareTablePage(browser);
  await enterAt(guest, link);

  // Seated opposite each other: each is told which paddle is theirs, and the
  // two answers are opposites.
  await expect.poll(() => labels(host.page), { timeout: CONVERGE_MS }).toEqual({
    left: 'You',
    right: 'Opponent',
  });
  await expect.poll(() => labels(guest.page), { timeout: CONVERGE_MS }).toEqual({
    left: 'Opponent',
    right: 'You',
  });

  // Playing, so neither has anything left to say — and the link goes with the
  // waiting it was for.
  await expect.poll(() => statusOf(host.page), { timeout: CONVERGE_MS }).toBe('');
  await expect.poll(() => statusOf(guest.page), { timeout: CONVERGE_MS }).toBe('');
  await expect(host.page.locator('#invite')).toBeHidden();

  // Both paddles out of the way, so there is a score to agree about.
  await parkPaddleAtTop(host.page);
  await parkPaddleAtTop(guest.page);
  await expectAgreedScore(host.page, guest.page);

  await host.close();
  await guest.close();
});

/*
 * `AC9: an id typed by hand joins a table a generated link created` stood here.
 * It went with the field it typed into — the one shrinkage
 * `two-buttons-and-hibernation` AC10 permits — and what it proved, that a
 * second browser reaches the table the first one made, is what `AC8` above
 * proves through the link, which is now the only way in.
 *
 * What takes its place is the case the field used to cover for: a game that has
 * a seat free again. Retyping the id was how a third person got in; the link is
 * all there is now, so the link has to come back.
 */

test('AC2: the link comes back when an opponent leaves, and still leads to this game', async ({
  browser,
}) => {
  const host = await prepareTablePage(browser);
  const link = await createTable(host);

  const guest = await prepareTablePage(browser);
  await enterAt(guest, link);
  await expect.poll(() => statusOf(host.page), { timeout: CONVERGE_MS }).toBe('');
  // Playing, so there is nobody to invite and no link on screen.
  await expect(host.page.locator('#invite')).toBeHidden();

  await guest.close();

  // A seat is free again, and the way in comes back with it — the same link,
  // for the same game, rather than a new game the friend was never sent.
  await expect
    .poll(() => statusOf(host.page), { timeout: CONVERGE_MS })
    .toBe('Your opponent left. Waiting for another player.');
  await expect(host.page.locator('#invite')).toBeVisible();
  await expect(host.page.locator('#invite-url')).toHaveText(link);

  // And it is a link that works: somebody opens it and takes the free paddle.
  const another = await prepareTablePage(browser);
  await enterAt(another, link);
  await expect.poll(() => labels(another.page), { timeout: CONVERGE_MS }).toEqual({
    left: 'Opponent',
    right: 'You',
  });
  await expect.poll(() => statusOf(host.page), { timeout: CONVERGE_MS }).toBe('');

  await host.close();
  await another.close();
});

test('AC10: with no clipboard the link is still there, and the page says so', async ({
  browser,
}) => {
  const host = await prepareTablePage(browser);
  // What an insecure origin or a browser that refuses looks like from the page:
  // both tiers gone, before anything on the page has run.
  await host.page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { get: () => undefined });
    Object.defineProperty(navigator, 'share', { get: () => undefined });
  });
  const link = await createTable(host);

  await host.page.locator('#invite-share').click();

  // Not silence: the player is told the thing they asked for did not happen.
  const note = host.page.locator('#invite-note');
  await expect(note).not.toHaveText('');
  expect(((await note.textContent()) ?? '').toLowerCase()).toContain('not available');

  // And the link is still on screen and still selectable, which is what makes
  // the message actionable rather than an apology.
  await expect(host.page.locator('#invite-url')).toHaveText(link);
  expect(await computedStyle(host.page, '#invite-url', 'user-select')).not.toBe('none');

  await host.close();
});

test('AC10: where the clipboard works, the link really lands on it', async ({
  browser,
  baseURL,
}) => {
  const host = await prepareTablePage(browser);
  await host.page
    .context()
    .grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseURL });
  // No share sheet, so the clipboard is the tier under test rather than one the
  // platform might have taken first. Chromium has none of its own here, but
  // asserting that would be asserting about the harness.
  await host.page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { get: () => undefined });
  });
  const link = await createTable(host);

  await expect(host.page.locator('#invite-share')).toHaveText('Copy link');
  await host.page.locator('#invite-share').click();

  await expect(host.page.locator('#invite-note')).toHaveText('Link copied.');
  expect(await host.page.evaluate(() => navigator.clipboard.readText())).toBe(link);

  await host.close();
});
