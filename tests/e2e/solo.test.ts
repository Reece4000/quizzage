// One team on its own, with the game's own timings. Nobody should be left waiting for a clock.
import { expect, test } from '@playwright/test';
import { launch, type Launched } from '../launch.ts';
import { closePages, Party } from '../party.ts';

let server: Launched;
test.beforeEach(async () => {
  server = await launch({ questionsPerRound: 4 });
});
test.afterEach(async ({ browser }) => {
  await closePages(browser);
  await server.finish();
});

test('a team that is ready gets the next question within seconds', async ({ browser }) => {
  const party = await Party.start(browser, server.url);
  const a = await party.join('Aces');
  await party.display.keyboard.press('Space');
  await a.ready();
  const gaps: number[] = [];
  for (let n = 1; n <= 4; n++) {
    await expect(a.page.getByText('No joker this time')).toBeVisible();
    await a.ready();
    await a.question.waitFor();
    if (gaps.length > 0) gaps.push(performance.now() - (gaps.pop() ?? 0));
    await a.answer(n !== 2);
    gaps.push(performance.now());
    await a.ready();
  }
  gaps.pop();
  console.log(`From an answer to the next question: ${gaps.map((ms) => `${(ms / 1000).toFixed(1)} s`).join(', ')}`);
  expect(gaps).toHaveLength(3);
  for (const gap of gaps) expect(gap).toBeLessThan(6000);

  // The scores, the rule of the speed round, and a 3, 2, 1.
  await party.on('scores');
  await a.ready();
  await party.on('intro');
  await a.ready();
  await party.on('countdown');
  await party.on('speed');
  await a.stumble();
  for (let i = 0; i < 5; i++) await a.race();
  await party.on('speedResults');
  await expect(a.page.getByText('You win 5 jokers:')).toBeVisible();
});
