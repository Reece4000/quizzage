// The small controls on the display, and the ways in and out of a game.
import { expect, test } from '@playwright/test';
import { KEY, launch, type Launched } from '../launch.ts';
import { closePages, Party, PHONE } from '../party.ts';

let server: Launched;
test.beforeEach(async () => {
  server = await launch({ introSeconds: 60, jokerSeconds: 60, answerSeconds: 60, revealSeconds: 60 });
});
test.afterEach(async ({ browser }) => {
  await closePages(browser);
  await server.finish();
});

test('pause, carry on, next and taking a team out', async ({ browser }) => {
  const party = await Party.start(browser, server.url);
  const { display } = party;
  await expect(display.getByRole('button', { name: 'Start the quiz' })).toBeDisabled();
  const a = await party.join('Aces');
  const b = await party.join('Bells');
  const c = await party.join('Crackers');

  // Pressed twice by someone in a hurry: it starts, and doesn't pause.
  await display.keyboard.press('Space');
  await party.on('intro');
  await display.keyboard.press('Space');
  await expect(a.page.getByRole('heading', { name: 'Everyone scores' })).toBeVisible();
  await party.next('joker');
  await party.next('answer');

  // Nothing counts in a pause, and the clock stands still.
  await display.keyboard.press('Space');
  for (const { page } of [a, b, c]) await expect(page.getByText('Paused')).toBeVisible();
  await expect(display.getByRole('heading', { name: 'Paused' })).toBeVisible();
  await expect(a.question).toBeHidden();
  await display.getByRole('button', { name: 'Carry on' }).click();
  await a.answer(true);
  await b.answer(true);

  // The last team still to answer goes, so the question is over.
  await party.row('Crackers').hover();
  await display.getByRole('button', { name: 'Take out Crackers' }).click();
  await display.getByRole('button', { name: 'Keep them' }).click();
  await expect(party.row('Crackers')).toBeVisible();
  await party.row('Crackers').hover();
  await display.getByRole('button', { name: 'Take out Crackers' }).click();
  await display.getByRole('dialog').getByRole('button', { name: 'Take out' }).click();
  await party.on('reveal');
  await expect(party.row('Crackers')).toBeHidden();
  await expect(c.page.getByText('Your team was taken out')).toBeVisible();

  // They can come back, as a new team.
  await c.page.getByRole('button', { name: 'Join again' }).click();
  await c.page.getByLabel('Your team’s name').fill('Crackers again');
  await c.page.getByRole('button', { name: 'Join' }).click();
  await expect(party.row('Crackers again')).toContainText('0');

  await display.getByRole('button', { name: 'Next' }).click();
  await party.on('joker');
  await expect(display.getByText('Question 2 of 10')).toBeVisible();
});

test('without the key a display only watches', async ({ browser }) => {
  const party = await Party.start(browser, server.url);
  const a = await party.join('Aces');
  const guest = await (await browser.newContext()).newPage();
  await guest.goto(`${server.url}/watch`);
  await guest.getByLabel('The 4 letters').fill(party.code.toLowerCase());
  await guest.keyboard.press('Enter');
  await expect(guest.getByRole('heading', { name: 'Scan to play' })).toBeVisible();
  await expect(guest.getByText('Aces')).toBeVisible();
  // The one button is for the sound, which is off: the other display has the band.
  const buttons = guest.getByRole('button');
  await expect(buttons).toHaveText(['🔇 Sound off']);
  await guest.keyboard.press('Space');
  await guest.keyboard.press('ArrowRight');

  await party.display.keyboard.press('Space');
  await party.on('intro');
  await guest.locator('main.on-intro').waitFor();
  await expect(buttons).toHaveCount(1);

  // A phone gets nowhere near the controls by changing its address.
  await a.page.goto(`${server.url}/screen`);
  await expect(a.page.getByLabel('Password')).toBeVisible();
  await a.page.getByLabel('Password').fill('not the password');
  await a.page.getByRole('button', { name: 'Sign in' }).click();
  await expect(a.page.getByText('That isn’t the password.').first()).toBeVisible();
  await expect(a.page.getByRole('button', { name: 'New game' })).toHaveCount(0);
});

test('the quiz master signs in and names a quiz, and phones see the name', async ({ browser }) => {
  const display = await (await browser.newContext()).newPage();
  await display.goto(server.url);
  await display.getByRole('link', { name: 'Run a quiz' }).click();
  await display.getByLabel('Password').fill(KEY);
  await display.getByRole('button', { name: 'Sign in' }).click();
  await display.getByLabel('Name of the quiz').fill('Christmas at Number 9');
  await display.getByRole('button', { name: 'New game' }).click();
  await expect(display.getByText('Christmas at Number 9')).toBeVisible();
  await display.waitForURL(/\/screen\/[A-Z]{4}$/);

  // All that a phone needs is the link in the QR code.
  const phone = await (await browser.newContext({ viewport: PHONE })).newPage();
  await phone.goto(`${server.url}/${display.url().slice(-4)}`);
  await expect(phone.getByRole('heading', { name: 'Christmas at Number 9' })).toBeVisible();
  await expect(phone.getByLabel('Password')).toHaveCount(0);

  await display.goto(`${server.url}/screen`);
  await expect(display.getByRole('link', { name: /Christmas at Number 9/ })).toBeVisible();
  await display.getByRole('button', { name: 'Sign out' }).click();
  await display.goto(`${server.url}/screen`);
  await expect(display.getByLabel('Password')).toBeVisible();
});

test('the sound can be turned off, and stays off', async ({ browser }) => {
  const { display } = await Party.start(browser, server.url);
  const button = display.locator('button.sound');
  await expect(button).toHaveText('🔊 Sound');
  await display.keyboard.press('m');
  await expect(button).toHaveText('🔇 Sound off');
  await display.reload();
  await expect(button).toHaveText('🔇 Sound off');
  await button.click();
  await expect(button).toHaveText('🔊 Sound');
});

test('a remote on a phone moves the game on', async ({ browser }) => {
  const party = await Party.start(browser, server.url);
  await party.join('Aces');
  const remote = await (await browser.newContext({ viewport: PHONE })).newPage();
  await remote.goto(`${server.url}/host#key=${KEY}`);
  // The key doesn't stay in the address, for anyone looking over a shoulder.
  await expect(remote).not.toHaveURL(new RegExp(KEY));
  await remote.getByRole('link', { name: party.code }).click();
  await remote.getByRole('button', { name: 'Start the quiz' }).click();
  await party.on('intro');
});
