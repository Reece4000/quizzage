// Plays the start of a game in real browsers and takes a picture of every kind of screen:
// npm run screenshots -- [folder]
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { launch } from './launch.ts';
import { Party, TV } from './party.ts';

const out = resolve(process.argv[2] ?? 'test-results/screenshots');
mkdirSync(out, { recursive: true });

const TEAMS = ['The Sprouts', 'Gran’s Gang', 'Elf & Safety', 'Yule Know', 'Mince Spies', 'Sleigh Belles'];
const crowd = Number(process.env.TEAMS ?? 0);
const width = Number(process.env.TV_WIDTH ?? 0);
const tv = width ? { width, height: Math.round((width * 9) / 16) } : TV;
const phoneSize = process.env.SMALL ? { width: 320, height: 568 } : undefined;

const server = await launch({ questionsPerRound: 3, jokerSeconds: 60, answerSeconds: 20 });
const browser = await chromium.launch();
try {
  const party = await Party.start(browser, server.url, { tv });
  let n = 0;
  const take = async (what: string, ...who: ('screen' | 'host' | number)[]) => {
    n += 1;
    await Promise.all(
      who.map((each) => {
        const page = typeof each === 'string' ? party[each] : party.phones[each]?.page;
        const name = typeof each === 'string' ? each : `phone${each}`;
        const path = `${out}/${`${n}`.padStart(2, '0')}-${what}-${name}.png`;
        return page?.screenshot({ path, animations: 'disabled' });
      }),
    );
  };
  await take('empty', 'screen', 'host');
  for (const [i, name] of TEAMS.entries()) await party.join(name, 1 + (i % 3), phoneSize);
  const more = Array.from({ length: Math.max(0, crowd - TEAMS.length) }, (_, i) => i);
  await Promise.all(more.map((i) => party.join(`Long Named Team ${i}`, 3)));
  const [a, b, c, d, ...rest] = party.phones;
  if (!a || !b || !c || !d) throw new Error('Not enough phones');
  await take('lobby', 'screen', 'host', 0);
  await party.next('Start the quiz');
  await party.on('intro');
  await take('rule', 'screen', 'host', 0);
  await party.next('First question');
  await party.on('joker');
  await take('jokers', 'screen', 'host', 0);
  await a.joker('Thief', b.name);
  await c.page.locator('.jokers button', { hasText: 'Thief' }).click();
  await take('picked', 'screen', 0, 2);
  await c.page.getByRole('button', { name: 'Back' }).click();
  await c.joker('Double');
  await d.joker('Block', rest[0]?.name);
  await rest[1]?.joker('50/50');
  await party.next('Show the question');
  await party.on('answer');
  await b.answer(true);
  await c.answer(true);
  await take('question', 'screen', 'host', 0, 1, 4, 5);
  await a.answer(true);
  await d.answer(false);
  await party.next('Show the answer');
  await party.on('reveal');
  await take('reveal', 'screen', 'host', 0, 1, 2, 3, 4, 5);
  for (let i = 0; i < 2; i++) {
    await party.next('Next question');
    await party.on('joker');
    await party.next('Show the question');
    await party.on('answer');
    await Promise.all(party.phones.map((phone) => phone.answer(i === 0 || phone !== a)));
    await party.on('reveal');
  }
  await party.next('Show the scores');
  await party.on('scores');
  await take('scores', 'screen', 'host', 0);
  await party.next('On to the next round');
  await party.on('intro');
  await take('speed-rule', 'screen', 0);
  await party.next('Go!');
  await party.on('speed');
  for (const [i, phone] of [a, b, c].entries()) {
    for (let q = 0; q <= i; q++) await phone.race();
  }
  await (await d.button(false)).click();
  await d.page.locator('.wait').waitFor();
  await take('speed', 3, 'screen', 'host', 1);
  for (const phone of [c, a, b]) {
    while (await phone.question.isVisible()) await phone.race();
  }
  await take('finished', 'screen', 2);
  await party.next('Stop the speed round');
  await party.on('speedResults');
  await take('won', 'screen', 'host', 0, 3);
  await party.next('On to the next round');
  await party.on('intro');
  await take('top-three-rule', 'screen', 0);
  await party.next('First question');
  await party.on('joker');
  await b.joker('Thief', a.name);
  await party.next('Show the question');
  await party.on('answer');
  await a.answer(false);
  await b.answer(true);
  await c.answer(false);
  await party.next('Show the answer');
  await party.on('reveal');
  await take('minus', 'screen', 0, 1, 2);
  for (;;) {
    const label = await party.host.locator('.next').innerText();
    await party.next(label);
    if (label === 'Show the winner') break;
  }
  await party.on('final');
  await take('final', 'screen', 'host', 0, 1);
} finally {
  await browser.close();
  await server.finish();
}
