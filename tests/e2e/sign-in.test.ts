// Signing in with Google in real browsers, with a pretend Google to choose an account at.
import { type Browser, expect, type Page, test, webkit } from '@playwright/test';
import { FakeGoogle, QUIZ_MASTER, SOMEONE_ELSE } from '../google.ts';
import { launch, type Launched } from '../launch.ts';
import { closePages, PHONE, silence } from '../party.ts';

let google: FakeGoogle;
let server: Launched;
let safari: Browser;
test.beforeAll(async () => {
  safari = await webkit.launch();
});
test.afterAll(() => safari.close());
test.beforeEach(async () => {
  google = await FakeGoogle.start();
  server = await launch({ introSeconds: 60, jokerSeconds: 60 }, google.env());
});
test.afterEach(async ({ browser }) => {
  await Promise.all([closePages(browser), closePages(safari)]);
  await server.finish();
  await google.close();
});

async function newPage(browser: Browser, viewport = { width: 1440, height: 900 }): Promise<Page> {
  const context = await browser.newContext({ viewport });
  await silence(context);
  return context.newPage();
}

const signIn = (page: Page) => page.getByRole('link', { name: 'Sign in with Google' });

for (const engine of ['Chrome', 'Safari']) {
  test(`in ${engine}: sign in, run a game, reload it, and sign out`, async ({ browser }) => {
    const display = await newPage(engine === 'Safari' ? safari : browser);
    await display.goto(server.url);
    await display.getByRole('link', { name: 'Run a quiz' }).click();
    await expect(display.getByRole('heading', { name: 'Run a quiz' })).toBeVisible();
    await expect(display.getByLabel('Password')).toHaveCount(0);

    // The wrong account first.
    await signIn(display).click();
    await display.getByRole('link', { name: SOMEONE_ELSE }).click();
    await expect(display.getByRole('alert')).toHaveText(`${SOMEONE_ELSE} can’t run quizzes here.`);
    await expect(display.getByRole('button', { name: 'New game' })).toHaveCount(0);
    await display.getByRole('link', { name: 'Choose another account' }).click();
    await display.getByRole('link', { name: QUIZ_MASTER }).click();

    await display.getByLabel('Name of the quiz').fill('Christmas at Number 9');
    await display.getByRole('button', { name: 'New game' }).click();
    await display.waitForURL(/\/screen\/[A-Z]{4}$/);

    // A phone needs the code, and is never asked who it is.
    const phone = await newPage(browser, PHONE);
    await phone.goto(`${server.url}/${display.url().slice(-4)}`);
    await phone.getByLabel('Your team’s name').fill('Aces');
    await phone.getByRole('button', { name: 'Join' }).click();
    await expect(phone.getByRole('heading', { name: 'You’re in!' })).toBeVisible();

    await expect(display.getByText('Aces', { exact: true })).toBeVisible();
    await display.keyboard.press('Space');
    await display.locator('main.on-intro').waitFor();
    await display.reload();
    await display.locator('main.on-intro').waitFor();
    // Another server takes over, and the display still runs the game.
    await server.kill();
    await server.start();
    await display.reload();
    await display.locator('main.on-intro').waitFor();
    await expect(async () => {
      await display.keyboard.press('ArrowRight');
      await display.locator('main.on-joker').waitFor({ timeout: 250 });
    }).toPass();

    await display.goto(`${server.url}/screen`);
    await expect(display.getByRole('link', { name: /Christmas at Number 9/ })).toBeVisible();
    await display.getByRole('button', { name: 'Sign out' }).click();
    await expect(display.getByRole('heading', { name: 'Join the quiz' })).toBeVisible();
    await display.goto(`${server.url}/screen`);
    await expect(signIn(display)).toBeVisible();
  });
}

test('the remote and the sounds ask for it too, and it leads back to them', async ({ browser }) => {
  const remote = await newPage(browser, PHONE);
  await remote.goto(`${server.url}/sounds`);
  await expect(remote.getByRole('button')).toHaveCount(0);
  // Changing their mind is fine.
  await signIn(remote).click();
  await remote.getByRole('link', { name: 'Cancel' }).click();
  await expect(remote.getByRole('alert')).toHaveText('You didn’t finish signing in.');
  await remote.goto(`${server.url}/host`);
  await signIn(remote).click();
  await remote.getByRole('link', { name: QUIZ_MASTER }).click();
  await expect(remote).toHaveURL(`${server.url}/host`);
  await expect(remote.getByRole('button', { name: 'New game' })).toBeVisible();

  const sounds = await remote.context().newPage();
  await sounds.goto(`${server.url}/sounds`);
  await expect(sounds.getByRole('heading', { name: 'Effects' })).toBeVisible();

  // Signed out on one page: the other finds out as soon as it has to call the server again.
  await remote.context().clearCookies();
  await server.kill();
  await server.start();
  await remote.getByRole('button', { name: 'Sign in again' }).click();
  await expect(signIn(remote)).toBeVisible();
});
