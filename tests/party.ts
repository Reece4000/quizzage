// A room full of real browsers: the shared display, which runs the game, and some phones.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import type { BankQuestion } from '../game/pick.ts';
import { KEY, QUESTIONS } from './launch.ts';

const BANK = readdirSync(QUESTIONS)
  .filter((file) => file.endsWith('.json'))
  .flatMap((file) => JSON.parse(readFileSync(join(QUESTIONS, file), 'utf8')) as BankQuestion[]);

/** What a person who knows everything would answer. */
export function rightAnswer(question: string): string {
  const found = BANK.find((q) => q.question === question);
  if (!found) throw new Error(`Not one of ours: ${question}`);
  return found.correct;
}

export const PHONE = { width: 390, height: 844 };
export const TV = { width: 1920, height: 1080 };

/**
 * Keeps every page of a browser window off the speakers. Someone may be working beside a test, and
 * Safari's engine plays out loud even without a window. The sounds are still made, as far as a volume
 * of 0. A test that opens a display must call this before it opens the page.
 */
export async function silence(context: BrowserContext) {
  await context.addInitScript(() => {
    const real = Object.getOwnPropertyDescriptor(BaseAudioContext.prototype, 'destination');
    const ends = new WeakMap<BaseAudioContext, GainNode>();
    Object.defineProperty(BaseAudioContext.prototype, 'destination', {
      configurable: true,
      get(this: BaseAudioContext) {
        const speakers = real?.get?.call(this) as AudioNode;
        // One that only writes to a file is heard by nobody.
        if (this instanceof OfflineAudioContext) return speakers;
        let end = ends.get(this);
        if (!end) {
          end = this.createGain();
          end.gain.value = 0;
          end.connect(speakers);
          ends.set(this, end);
        }
        return end;
      },
    });
  });
}

/** Stops a test before it makes a noise, if `silence` didn't take. Nothing is played to find out. */
async function mustBeSilent(page: Page) {
  const silent = await page.evaluate(() => {
    const ctx = new AudioContext();
    const { destination } = ctx;
    void ctx.close();
    return destination instanceof GainNode && destination.gain.value === 0;
  });
  if (!silent) throw new Error('This display would play out loud');
}

export class Phone {
  readonly name: string;
  readonly page: Page;
  readonly context: BrowserContext;

  constructor(name: string, page: Page) {
    this.name = name;
    this.page = page;
    this.context = page.context();
  }

  get question() {
    return this.page.locator('h1.question');
  }

  get answers() {
    return this.page.locator('.answers button.answer');
  }

  /** The button of the right answer to the question on show, or of a wrong one. */
  async button(right: boolean): Promise<Locator> {
    const answer = rightAnswer(await this.question.innerText());
    const choices = await this.answers.locator('> span').allInnerTexts();
    const correct = choices.indexOf(answer);
    const gone = await this.answers.evaluateAll((all) =>
      all.map((button) => button.classList.contains('gone')),
    );
    const wrong = choices.findIndex((_, i) => i !== correct && !gone[i]);
    return this.answers.nth(right ? correct : wrong);
  }

  /** Taps, and waits until the server has it. */
  async answer(right: boolean) {
    await (await this.button(right)).click();
    await this.page
      .locator('.confirm[data-confirmed=true], .result, .message')
      .first()
      .waitFor({ timeout: 5000 });
  }

  /** Answers a question of a speed round, and waits for the next one or the finish. */
  async race() {
    const before = await this.question.innerText();
    await (await this.button(true)).click();
    await this.page.waitForFunction(
      (text) => document.querySelector('h1.question')?.textContent !== text,
      before,
    );
  }

  /** Gets one wrong in a speed round, which brings another question at once. */
  async stumble() {
    const before = await this.question.innerText();
    await (await this.button(false)).click();
    await this.page.waitForFunction(
      (text) => document.querySelector('h1.question')?.textContent !== text,
      before,
    );
  }

  /** Taps the button that says this team needs no more time. */
  async ready() {
    await this.page.locator('button.ready').click();
  }

  async joker(name: string, target?: string) {
    await this.page.locator('.jokers button', { hasText: name }).click();
    if (target) await this.page.locator('.targets button', { hasText: target }).click();
    await this.page.locator('.message .joker-icon').waitFor();
  }
}

export class Party {
  readonly browser: Browser;
  readonly url: string;
  readonly display: Page;
  readonly code: string;
  readonly phones: Phone[] = [];
  /** Called with each new page before it opens. */
  readonly #meet: (page: Page, who: string) => void;

  private constructor(
    display: Page,
    url: string,
    code: string,
    browser: Browser,
    meet: (page: Page, who: string) => void,
  ) {
    this.display = display;
    this.url = url;
    this.code = code;
    this.browser = browser;
    this.#meet = meet;
  }

  /**
   * Opens the display with the link the server prints, and starts a new game on it. `extras`: with a
   * picture round and a music round.
   */
  static async start(
    browser: Browser,
    url: string,
    { tv = TV, meet = (_page: Page, _who: string) => {}, extras = false } = {},
  ): Promise<Party> {
    const context = await browser.newContext({ viewport: tv });
    await silence(context);
    const display = await context.newPage();
    meet(display, 'display');
    await display.goto(`${url}/screen#key=${KEY}`);
    await mustBeSilent(display);
    for (const name of ['Picture round', 'Music round']) {
      await display.getByRole('switch', { name }).setChecked(extras);
    }
    await display.getByRole('button', { name: 'New game' }).click();
    await display.waitForURL(/\/screen\/[A-Z]{4}$/);
    await display.getByRole('heading', { name: 'Scan to play' }).waitFor();
    return new Party(display, url, display.url().slice(-4), browser, meet);
  }

  /** `on` another kind of browser, or `at` another address. */
  async join(
    name: string,
    people = 2,
    { viewport = PHONE, on = this.browser, at = this.url } = {},
  ): Promise<Phone> {
    const context = await on.newContext({
      viewport,
      hasTouch: true,
      isMobile: true,
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    this.#meet(page, name);
    await page.goto(`${at}/${this.code}`);
    await page.getByLabel('Your team’s name').fill(name);
    await page.getByRole('radio', { name: `${people}` }).check();
    await page.getByRole('button', { name: 'Join' }).click();
    await page.getByRole('heading', { name: 'You’re in!' }).waitFor();
    const phone = new Phone(name, page);
    this.phones.push(phone);
    return phone;
  }

  /** Waits for the display to get to this part of the game. */
  async on(stage: string, timeout = 30_000) {
    await this.display.locator(`main.on-${stage}`).waitFor({ timeout });
  }

  /** Moves on with the right arrow, once the display takes it, to this part of the game. */
  async next(stage: string) {
    const there = this.display.locator(`main.on-${stage}`);
    for (;;) {
      await this.display.keyboard.press('ArrowRight');
      try {
        return await there.waitFor({ timeout: 250 });
      } catch {
        // Too soon after the last one: a double press is ignored.
      }
    }
  }

  /** A team's row on the scoreboard. */
  row(name: string): Locator {
    return this.display.locator('aside li, .standings li, .chips li', { hasText: name });
  }
}

/** Browsers outlive a test, and pages left open would go on looking for a server that is gone. */
export async function closePages(browser: Browser) {
  await Promise.all(browser.contexts().map((context) => context.close()));
}

/** Once everything has landed, nothing runs off the screen, or under the foot of the display. */
export const fits = (page: Page): Promise<boolean> =>
  page.evaluate(async () => {
    const landing = document
      .getAnimations()
      .filter(({ effect }) => effect?.getTiming().iterations !== Infinity);
    await Promise.allSettled(landing.map(({ finished }) => finished));
    const { scrollWidth, scrollHeight } = document.documentElement;
    if (scrollWidth > innerWidth || scrollHeight > innerHeight + 1) return false;
    const foot = document.querySelector('.screen footer')?.getBoundingClientRect().top;
    if (foot === undefined) return true;
    const inside = document.querySelectorAll('.stage *, aside li');
    return [...inside].every((item) => item.getBoundingClientRect().bottom <= foot + 1);
  });
