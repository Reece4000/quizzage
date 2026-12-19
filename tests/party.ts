// A room full of real browsers: a quiz master, a big screen and some phones.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Browser, BrowserContext, Locator, Page } from '@playwright/test';
import type { BankQuestion } from '../game/pick.ts';
import { KEY } from './launch.ts';

const dir = join(import.meta.dirname, 'fixtures/questions');
export const BANK = readdirSync(dir).flatMap(
  (file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as BankQuestion[],
);

/** What a person who knows everything would answer. */
export function rightAnswer(question: string): string {
  const found = BANK.find((q) => q.question === question);
  if (!found) throw new Error(`Not one of ours: ${question}`);
  return found.correct;
}

export const PHONE = { width: 390, height: 844 };
export const TV = { width: 1920, height: 1080 };
export const LAPTOP = { width: 1280, height: 800 };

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

  async joker(name: string, target?: string) {
    await this.page.locator('.jokers button', { hasText: name }).click();
    if (target) await this.page.locator('.targets button', { hasText: target }).click();
    await this.page.locator('.message .joker-icon').waitFor();
  }
}

export class Party {
  readonly browser: Browser;
  readonly url: string;
  readonly host: Page;
  readonly screen: Page;
  readonly code: string;
  readonly phones: Phone[] = [];
  /** Called with each new page before it opens. */
  readonly #meet: (page: Page, who: string) => void;

  private constructor(
    browser: Browser,
    url: string,
    host: Page,
    screen: Page,
    code: string,
    meet: (page: Page, who: string) => void,
  ) {
    this.browser = browser;
    this.url = url;
    this.host = host;
    this.screen = screen;
    this.code = code;
    this.#meet = meet;
  }

  static async start(
    browser: Browser,
    url: string,
    { tv = TV, hostSize = LAPTOP, meet = (_page: Page, _who: string) => {} } = {},
  ): Promise<Party> {
    const open = async (who: string, viewport: { width: number; height: number }) => {
      const context = await browser.newContext({ viewport });
      const page = await context.newPage();
      meet(page, who);
      return page;
    };
    const host = await open('host', hostSize);
    await host.goto(`${url}/host#key=${KEY}`);
    await host.getByRole('button', { name: 'New game' }).click();
    await host.waitForURL(/\/host\/[A-Z]{4}$/);
    const code = host.url().slice(-4);
    const screen = await open('screen', tv);
    await screen.goto(`${url}/screen/${code}`);
    await screen.getByRole('heading', { name: 'Scan to play' }).waitFor();
    return new Party(browser, url, host, screen, code, meet);
  }

  async join(name: string, people = 2, viewport = PHONE): Promise<Phone> {
    const context = await this.browser.newContext({
      viewport,
      hasTouch: true,
      isMobile: this.browser.browserType().name() !== 'firefox',
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    this.#meet(page, name);
    await page.goto(`${this.url}/${this.code}`);
    await page.getByLabel('Your team’s name').fill(name);
    await page.getByRole('radio', { name: `${people}` }).check();
    await page.getByRole('button', { name: 'Join' }).click();
    await page.getByRole('heading', { name: 'You’re in!' }).waitFor();
    const phone = new Phone(name, page);
    this.phones.push(phone);
    return phone;
  }

  /** The quiz master presses the button, which must say this. */
  async next(label: string) {
    const button = this.host.locator('.next', { hasText: label });
    await button.click();
    // Two screens in a row never have the same button, so this is the next one.
    await button.waitFor({ state: 'detached' });
  }

  /** Waits for the big screen to get to this part of the game. */
  async on(stage: string) {
    await this.screen.locator(`main.on-${stage}`).waitFor({ timeout: 30_000 });
  }
}
