// Choosing what the questions are about, on the big screen and on the remote.
import { type Browser, expect, test } from '@playwright/test';
import type { CreatedEvent } from '../../game/types.ts';
import { readLog } from '../../server/log.ts';
import { KEY, launch, type Launched } from '../launch.ts';
import { closePages, PHONE, TV } from '../party.ts';

let server: Launched;
test.beforeAll(async () => {
  // Small enough a game for the questions the tests have.
  server = await launch({ questionsPerRound: 5 });
});
test.afterEach(({ browser }) => closePages(browser));
test.afterAll(() => server?.finish());

const setUp = async (browser: Browser, at: 'screen' | 'host') => {
  const page = await (await browser.newContext({ viewport: at === 'host' ? PHONE : TV })).newPage();
  await page.goto(`${server.url}/${at}#key=${KEY}`);
  return page;
};

for (const at of ['screen', 'host'] as const) {
  test(`one tap on the ${at} chooses a set, and phones and the big screen say which`, async ({
    browser,
  }) => {
    const page = await setUp(browser, at);
    await expect(page.getByRole('radio', { name: 'Everything' })).toBeChecked();
    // Too few for a game, and it says so here rather than halfway through.
    await expect(page.getByRole('radio', { name: /Winter.*Too few questions/ })).toBeDisabled();
    await page.locator('label', { hasText: 'Christmas' }).click();
    await page.getByRole('button', { name: 'New game' }).click();
    await page.waitForURL(new RegExp(`/${at}/[A-Z]{4}$`));
    const code = page.url().slice(-4);

    const display = await setUp(browser, 'screen');
    await display.goto(`${server.url}/screen/${code}`);
    await expect(display.locator('.set')).toHaveText('🎄 Christmas');
    const phone = await (await browser.newContext({ viewport: PHONE })).newPage();
    await phone.goto(`${server.url}/${code}`);
    await expect(phone.locator('.set')).toHaveText('🎄 Christmas');

    const { rounds } = readLog(server.logOf(code)).lines[0] as CreatedEvent;
    const asked = new Set(rounds.flatMap((round) => round.questions.map((q) => q.category)));
    expect([...asked].toSorted()).toEqual(['christmas', 'winter']);
  });
}

test('without a choice it’s about everything, and no screen makes a point of it', async ({
  browser,
}) => {
  const page = await setUp(browser, 'screen');
  await page.getByRole('button', { name: 'New game' }).click();
  await page.getByRole('heading', { name: 'Scan to play' }).waitFor();
  await expect(page.locator('.set')).toHaveCount(0);
});
