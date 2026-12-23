// Plays the start of a game in real browsers and takes a picture of every kind of screen:
// npm run screenshots -- [folder]
// TEAMS=30 fills the room, SMALL=1 uses the smallest phone, TV_WIDTH=1280 a smaller display, and
// QUESTIONS=questions asks the real ones. It says so when something doesn't fit on its screen.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { KEY, launch } from './launch.ts';
import { fits, Party, PHONE, TV } from './party.ts';

const out = resolve(process.argv[2] ?? 'test-results/screenshots');
mkdirSync(out, { recursive: true });

const TEAMS = ['The Sprouts', 'Gran’s Gang', 'Elf & Safety', 'Yule Know', 'Mince Spies', 'Sleigh Belles'];
const crowd = Number(process.env.TEAMS ?? 0);
const width = Number(process.env.TV_WIDTH ?? 0);
const tv = width ? { width, height: Math.round((width * 9) / 16) } : TV;
const size = process.env.SMALL ? { width: 320, height: 568 } : PHONE;

const nameOf = (page: Page) => {
  const { pathname } = new URL(page.url());
  if (pathname.startsWith('/host')) return 'remote';
  return pathname.startsWith('/screen') ? 'display' : 'phone';
};

const server = await launch({
  questionsPerRound: 2,
  questionsPerMediaRound: 2,
  jokerSeconds: 60,
  answerSeconds: 60,
  introSeconds: 60,
  revealSeconds: 60,
  scoresSeconds: 60,
  speedResultsSeconds: 60,
  speedWaitSeconds: 5,
});
const browser = await chromium.launch();
try {
  const party = await Party.start(browser, server.url, { tv });
  const { display, phones } = party;
  let n = 0;
  const take = async (what: string, ...who: ('display' | number | Page)[]) => {
    n += 1;
    await Promise.all(
      who.map(async (each) => {
        const page =
          each === 'display' ? display : typeof each === 'number' ? phones[each]?.page : each;
        const name =
          typeof each === 'number' ? `phone${each}` : each === 'display' ? each : nameOf(each);
        if (page && !(await fits(page))) console.warn(`${what} on ${name} doesn’t fit`);
        const path = `${out}/${`${n}`.padStart(2, '0')}-${what}-${name}.png`;
        return page?.screenshot({ path, animations: 'disabled' });
      }),
    );
  };
  await take('empty', 'display');
  for (const [i, name] of TEAMS.entries()) await party.join(name, 1 + (i % 3), { viewport: size });
  const more = Array.from({ length: Math.max(0, crowd - TEAMS.length) }, (_, i) => i);
  await Promise.all(more.map((i) => party.join(`Long Named Team ${i}`, 3)));
  const [a, b, c, d, e, f] = phones;
  if (!a || !b || !c || !d || !e || !f) throw new Error('Not enough phones');
  const remote = await (await browser.newContext({ viewport: size })).newPage();
  await remote.goto(`${server.url}/host/${party.code}#key=${KEY}`);
  await remote.locator('.next').waitFor();
  await take('lobby', 'display', 0, remote);

  await display.keyboard.press('Space');
  await party.on('intro');
  await take('rule', 'display', 0);
  await party.next('joker');
  await take('jokers', 'display', 0, remote);
  await a.joker('Thief', b.name);
  await c.page.locator('.jokers button', { hasText: 'Thief' }).click();
  await take('picked', 'display', 0, 2);
  await c.page.getByRole('button', { name: 'Back' }).click();
  await c.joker('Double');
  await d.joker('Block', e.name);
  await f.joker('50/50');
  await party.next('answer');
  await b.answer(true);
  await c.answer(true);
  await f.page.goto('about:blank');
  await party.row(f.name).getByText('Phone dropped').waitFor();
  await take('question', 'display', 0, 1, 4, remote);
  await f.page.goBack();
  await f.question.waitFor();
  await take('fifty', 5);
  await a.answer(true);
  await d.answer(false);
  await display.keyboard.press('Space');
  await a.page.getByText('Paused').waitFor();
  await take('paused', 'display', 0);
  await display.keyboard.press('Space');
  await a.page.locator('.confirm').waitFor();
  await party.next('reveal');
  await take('reveal', 'display', 0, 1, 2, 3, 4, 5, remote);
  await party.next('joker');
  await party.next('answer');
  await Promise.all(phones.map((phone) => phone.answer(phone !== a)));
  await party.on('reveal');
  await take('everyone', 'display', 0);
  await party.next('scores');
  await take('scores', 'display', 0);

  await party.next('intro');
  await take('speed-rule', 'display', 0);
  await party.next('countdown');
  await take('count-in', 'display', 0);
  await party.on('speed');
  for (const [i, phone] of [a, b, c].entries()) for (let q = 0; q <= i; q++) await phone.race();
  await (await d.button(false)).click();
  await d.page.locator('.wait').waitFor();
  await take('speed', 3, 'display', 1);
  for (const phone of [c, a, b]) while (await phone.question.isVisible()) await phone.race();
  await take('finished', 'display', 2);
  await party.next('speedResults');
  await take('won', 'display', 0, 3);

  await party.next('intro');
  await take('top-three-rule', 'display', 0);
  await party.next('joker');
  await b.joker('Thief', a.name);
  await party.next('answer');
  await a.answer(false);
  await b.answer(true);
  await c.answer(false);
  await party.next('reveal');
  await take('minus', 'display', 0, 1, 2);
  await party.row(c.name).hover();
  await party.row(c.name).getByRole('button').click();
  await take('remove', 'display');
  await display.getByRole('button', { name: 'Take out' }).last().click();
  await c.page.getByText('taken out').waitFor();
  await take('removed', 2);
  for (const stage of ['joker', 'answer', 'reveal', 'scores', 'intro', 'countdown', 'speed', 'speedResults', 'intro']) {
    await party.next(stage);
  }
  await take('last-rule', 'display', 0);
  for (const stage of ['joker', 'answer', 'reveal', 'joker', 'answer', 'reveal', 'final']) {
    await party.next(stage);
  }
  await take('and-now', 'display', 0);
  await display.locator('.finale.over').waitFor();
  await b.page.getByRole('heading', { name: 'And the winner' }).waitFor({ state: 'hidden' });
  await take('final', 'display', 0, 1);

  // Another game, for the picture round and the music round.
  const other = await Party.start(browser, server.url, { tv, extras: true });
  for (const [i, name] of TEAMS.entries()) await other.join(name, 1 + (i % 3), { viewport: size });
  const crowded = Array.from({ length: Math.max(0, crowd - TEAMS.length) }, (_, i) => i);
  await Promise.all(crowded.map((i) => other.join(`Long Named Team ${i}`, 3)));
  const [first, second, third] = other.phones;
  if (!first || !second || !third) throw new Error('Not enough phones');
  for (const { name } of other.phones) await other.row(name).waitFor();
  await other.display.keyboard.press('Space');
  for (const [kind, rule] of [
    ['picture', 'Look closely'],
    ['music', 'Listen closely'],
  ] as const) {
    const heading = other.display.getByRole('heading', { name: rule });
    while (!(await heading.isVisible())) {
      await other.display.keyboard.press('ArrowRight');
      await other.display.waitForTimeout(250);
    }
    await take(`${kind}-rule`, other.display, first.page);
    await other.next('joker');
    await first.joker('Thief', second.name);
    await third.joker('Double');
    await other.next('answer');
    await take(kind, other.display, first.page);
    for (const [i, phone] of other.phones.entries()) await phone.answer(i % 3 !== 0);
    await other.on('reveal');
    await take(`${kind}-reveal`, other.display, first.page);
  }
} finally {
  await browser.close();
  await server.finish();
}
