// The server dies in the middle of a question. Nobody loses anything.
import { expect, test } from '@playwright/test';
import { launch, type Launched } from '../launch.ts';
import { closePages, Party } from '../party.ts';

let server: Launched;
test.beforeEach(async () => {
  server = await launch({ questionsPerRound: 2 });
});
test.afterEach(async ({ browser }) => {
  await closePages(browser);
  await server.finish();
});

test('a game goes on after the server is killed', async ({ browser }) => {
  const party = await Party.start(browser, server.url);
  const { display } = party;
  const a = await party.join('Aces');
  const b = await party.join('Bells');
  await display.keyboard.press('Space');
  await party.next('joker');
  await a.joker('Double');
  await party.next('answer');
  await a.answer(true);

  await server.kill();
  await expect(b.page.getByText('Reconnecting…')).toBeVisible();
  // Bells tap while there is nothing there to hear it.
  await (await b.button(true)).click();
  await expect(b.page.getByText('Sending…')).toBeVisible();
  await server.start();

  await party.on('reveal');
  await expect(party.row('Aces').locator('> b')).toHaveText('30');
  await expect(party.row('Bells').locator('> b')).toHaveText('13');
  await expect(a.page.getByText('Your double counted')).toBeVisible();
  await party.next('joker');
});
