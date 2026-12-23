// Picture rounds and music rounds on the display, in Chrome and in Safari.
import { type Browser, expect, type Page, test, webkit } from '@playwright/test';
import { KEY, launch, type Launched } from '../launch.ts';
import { closePages, fits, Party, silence, TV } from '../party.ts';

/** A clip that the page began to play: how far in, and when, by the page's own clock. */
interface Started {
  from: number;
  at: number;
  length: number;
  stopped?: number;
}

declare global {
  interface Window {
    clips: Started[];
  }
}

/** Nobody can listen in a test, so this writes down every clip that is started and stopped. */
const listenIn = (page: Page) =>
  page.addInitScript(() => {
    window.clips = [];
    const { start, stop } = AudioBufferSourceNode.prototype;
    const all = new WeakMap<AudioBufferSourceNode, Started>();
    AudioBufferSourceNode.prototype.start = function begin(when = 0, from = 0) {
      // The game's own noises are loops of noise. A clip isn't one.
      if (!this.loop && this.buffer) {
        const wait = Math.max(0, when - this.context.currentTime);
        const clip = { from, at: performance.now() / 1000 + wait, length: this.buffer.duration };
        all.set(this, clip);
        window.clips.push(clip);
      }
      start.call(this, when, from);
    };
    AudioBufferSourceNode.prototype.stop = function end(when) {
      const clip = all.get(this);
      if (clip) clip.stopped ??= performance.now() / 1000;
      stop.call(this, when);
    };
  });

let server: Launched;
let safari: Browser;
test.beforeAll(async () => {
  server = await launch({
    questionsPerRound: 1,
    questionsPerSpeedRound: 1,
    questionsPerMediaRound: 2,
    answerSeconds: 60,
    introSeconds: 60,
    jokerSeconds: 60,
    revealSeconds: 60,
  });
  safari = await webkit.launch();
});
test.afterEach(async ({ browser }) => {
  await closePages(browser);
  await closePages(safari);
});
test.afterAll(async () => {
  await safari?.close();
  await server?.finish();
});

/** A game with one team, at the first question of a round, before its jokers. */
async function at(round: 'picture' | 'music', on: Browser) {
  const asked: string[] = [];
  const party = await Party.start(on, server.url, {
    extras: true,
    meet: (page, who) => {
      page.on('request', (request) => {
        if (request.url().includes('/media/')) asked.push(who);
      });
    },
  });
  const phone = await party.join('Aces');
  const { display } = party;
  // Space does nothing until the display has heard of a team.
  await expect(party.row('Aces')).toBeVisible();
  await display.keyboard.press('Space');
  await party.on('intro');
  const called = { picture: 'Look closely', music: 'Listen closely' }[round];
  for (;;) {
    if (await display.getByRole('heading', { name: called }).isVisible()) break;
    const before = await display.locator('main').getAttribute('class');
    await display.keyboard.press('ArrowRight');
    await display
      .waitForFunction((was) => document.querySelector('main')?.className !== was, before, {
        timeout: 400,
      })
      .catch(() => {});
  }
  return { party, phone, display, asked };
}

for (const name of ['Chrome', 'Safari']) {
  test(`a picture is on the display, and phones say to look at it: ${name}`, async ({ browser }) => {
    const { party, phone, display, asked } = await at('picture', name === 'Safari' ? safari : browser);
    await party.next('joker');
    await phone.ready();
    // Nobody presses anything here: the display says when it has the picture.
    await party.on('answer');
    const picture = display.locator('.picture img');
    await expect(picture).toBeVisible();
    const { width, height, natural } = await picture.evaluate((img: HTMLImageElement) => ({
      width: img.clientWidth,
      height: img.clientHeight,
      natural: img.naturalWidth,
    }));
    expect(natural).toBeGreaterThan(0);
    expect(width).toBeGreaterThan(TV.width / 3);
    expect(height).toBeGreaterThan(TV.height / 2.2);
    expect(await fits(display)).toBe(true);
    await expect(phone.page.getByText('Look at the big screen')).toBeVisible();
    await expect(phone.page.locator('img')).toHaveCount(0);

    await display.reload();
    await expect(picture).toBeVisible();
    await phone.answer(true);
    await party.on('reveal');
    await expect(picture).toBeVisible();
    expect(await fits(display)).toBe(true);
    expect(new Set(asked)).toEqual(new Set(['display']));
  });

  test(`a clip plays, stops for a pause, and carries on after a reload: ${name}`, async ({ browser }) => {
    const { party, phone, display, asked } = await at('music', name === 'Safari' ? safari : browser);
    await listenIn(display);
    // For the listening in to start. Some browsers remember the click from before, and some don't.
    await display.reload();
    await display.locator('h1').click();
    await expect(display.getByRole('alert')).toHaveCount(0);

    await party.next('joker');
    await phone.ready();
    await party.on('answer');
    const clips = () => display.evaluate(() => window.clips);
    await expect.poll(async () => (await clips()).length).toBe(1);
    const [first] = await clips();
    expect(first?.from).toBeLessThan(0.1);
    expect(first?.length).toBeCloseTo(4, 0);
    await expect(phone.page.getByText('Listen to the big screen')).toBeVisible();
    await expect(display.locator('.music i').first()).toBeVisible();
    expect(await fits(display)).toBe(true);

    await display.waitForTimeout(1500);
    await display.keyboard.press('Space');
    await expect(display.getByRole('heading', { name: 'Paused' })).toBeVisible();
    const heard = await display.evaluate(() => {
      const [clip] = window.clips;
      return clip?.stopped === undefined ? null : clip.stopped - clip.at;
    });
    expect(heard).toBeGreaterThan(1.4);
    await display.waitForTimeout(1000);
    expect(await clips()).toHaveLength(1);
    await display.keyboard.press('Space');
    await expect.poll(async () => (await clips()).length).toBe(2);
    const [, second] = await clips();
    // From where it was, as if there had been no pause.
    expect(Math.abs((second?.from ?? 0) - (heard ?? 0))).toBeLessThan(0.4);

    // A clip is shorter than the time to answer, so it comes round again.
    await expect.poll(async () => (await clips()).length, { timeout: 8000 }).toBe(3);
    const [, , third] = await clips();
    expect(third?.from).toBe(0);
    await display.waitForTimeout(1500);

    // After a reload the clip is where it would have been.
    await display.reload();
    await display.locator('h1').click();
    await expect.poll(async () => (await clips()).length).toBeGreaterThan(0);
    const [back] = await clips();
    expect(back?.from).toBeGreaterThan(1);

    await phone.answer(true);
    await party.on('reveal');
    const all = await clips();
    expect(all.at(-1)?.stopped, 'quiet once the answer is shown').toBeGreaterThan(0);
    expect(new Set(asked)).toEqual(new Set(['display']));
  });
}

test('a clip waits for the click that lets it be heard, and the display says so', async ({ browser }) => {
  const { party, phone, display: before } = await at('music', browser);
  // Another display takes over, one that nobody has touched, and a remote moves the game on.
  await before.close();
  const context = await browser.newContext({ viewport: TV });
  await silence(context);
  // Playwright looks at a page as if it had clicked on it, and this one must seem untouched.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'userActivation', { value: { hasBeenActive: false } });
  });
  const display = await context.newPage();
  await display.goto(`${server.url}/screen/${party.code}#key=${KEY}`);
  await expect(display.getByRole('alert')).toContainText('Click anywhere to turn the sound on');
  const remote = await (await browser.newContext()).newPage();
  await remote.goto(`${server.url}/host/${party.code}#key=${KEY}`);
  await remote.getByRole('button', { name: 'First question' }).click();
  await phone.ready();
  await display.locator('main.on-cue').waitFor();
  await expect(phone.page.getByText('The question is on its way')).toBeVisible();
  await expect(display.getByRole('alert')).toBeVisible();
  await display.waitForTimeout(500);
  await expect(display.locator('main.on-cue')).toBeVisible();
  await display.locator('main').click();
  await display.locator('main.on-answer').waitFor();
  await expect(display.getByRole('alert')).toHaveCount(0);

  await display.keyboard.press('m');
  await expect(display.getByRole('alert')).toContainText('Press M to turn it on');
});

test('pictures and clips that won’t load don’t stop the game', async ({ browser }) => {
  const { party, phone, display } = await at('picture', browser);
  await display.route('**/media/**', (route) => route.fulfill({ status: 404, body: 'Not found' }));
  await party.next('joker');
  await phone.ready();
  await party.on('answer');
  await expect(display.getByText('The picture won’t load. Have a guess!')).toBeVisible();
  await phone.answer(true);
  await party.on('reveal');

  // The next isn't a picture at all, whatever its name says.
  await display.unroute('**/media/**');
  await display.route('**/media/**', (route) => route.fulfill({ status: 200, body: 'Not a picture' }));
  await party.next('joker');
  await phone.ready();
  await party.on('answer');
  await expect(display.getByText('The picture won’t load. Have a guess!')).toBeVisible();
});

test('a picture that takes for ever is asked about all the same, and shown when it comes', async ({
  browser,
}) => {
  const { party, phone, display } = await at('picture', browser);
  let letGo = () => {};
  const held = new Promise<void>((done) => (letGo = done));
  await display.route('**/media/**', async (route) => {
    await held;
    await route.continue();
  });
  await party.next('joker');
  await phone.ready();
  await party.on('cue');
  await expect(display.getByText('The picture is on its way…')).toBeVisible();
  const from = Date.now();
  await party.on('answer');
  expect(Date.now() - from).toBeLessThan(9000);
  await expect(display.locator('.picture.missing')).toBeVisible();
  letGo();
  await expect(display.locator('.picture img')).toBeVisible();
});

test('the switches: on, off, and why one can’t be on', async ({ browser }) => {
  const display = await (await browser.newContext({ viewport: TV })).newPage();
  await display.goto(`${server.url}/screen#key=${KEY}`);
  const pictures = display.getByRole('switch', { name: 'Picture round' });
  const music = display.getByRole('switch', { name: 'Music round' });
  await expect(pictures).toBeChecked();
  await expect(music).toBeChecked();
  await music.uncheck();
  await display.getByRole('radio', { name: 'Christmas' }).check();
  await expect(pictures).not.toBeChecked();
  await expect(pictures).toBeDisabled();
  await expect(display.getByText('Too few pictures in this set')).toBeVisible();
  // Back to a set that has some: as they were.
  await display.getByRole('radio', { name: 'Everything' }).check();
  await expect(pictures).toBeChecked();
  await expect(music).not.toBeChecked();
  await pictures.uncheck();
  await display.getByRole('button', { name: 'New game' }).click();
  await display.getByRole('heading', { name: 'Scan to play' }).waitFor();
});
