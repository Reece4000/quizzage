// A full room: 60 team phones play a whole game against the real server, with the real display on
// a browser beside it. Says how long it takes from tapping an answer to knowing the server has it.
// Run nothing else while it measures: npm run test:load
//
// 59 of the phones are bare connections from this one program, so the time it takes to work for all
// of them counts against the server too. One is the real page in a real browser.
import { cpus } from 'node:os';
import { chromium } from '@playwright/test';
import type { TeamView } from '../../game/views.ts';
import { TestClient } from '../client.ts';
import { launch } from '../launch.ts';
import { Party, type Phone, rightAnswer } from '../party.ts';
import { readLines } from '../e2e/tally.ts';

const TEAMS = 60;
const LIMIT_MS = 100;

const sleep = (ms: number) => new Promise((resolve) => void setTimeout(resolve, ms));

const times = {
  'Spread over 2 seconds': [] as number[],
  'All at the same moment': [] as number[],
  'Speed round': [] as number[],
  'The real page, tap to "Locked in"': [] as number[],
  'The real page, tap to lit up': [] as number[],
};

/** Plays until the end. On odd questions everyone taps together, half a second after it opens. */
async function play(phone: TestClient<TeamView>) {
  let last = '';
  for (;;) {
    const { stage } = await phone.until(
      ({ stage: now }) =>
        now.name === 'final' ||
        ((now.name === 'answer' || now.name === 'speed') &&
          now.question !== null &&
          now.question.q !== last),
      120_000,
    );
    if (stage.name === 'final') return;
    if ((stage.name !== 'answer' && stage.name !== 'speed') || !stage.question) continue;
    const { q, text, choices } = stage.question;
    last = q;
    const speed = stage.name === 'speed';
    const together = !speed && stage.where.question % 2 === 1;
    await sleep(together ? 500 : Math.random() * 2000);
    const choice = speed ? choices.indexOf(rightAnswer(text)) : Math.floor(Math.random() * 4);
    const from = performance.now();
    const { outcome } = await phone.answer(q, choice);
    const took = performance.now() - from;
    if (outcome !== (speed ? 'right' : 'locked')) throw new Error(`A tap was ${outcome}`);
    times[
      speed ? 'Speed round' : together ? 'All at the same moment' : 'Spread over 2 seconds'
    ].push(took);
  }
}

/** The same on the real page, timed inside it from the tap itself. */
async function playForReal({ page }: Phone, questions: number) {
  for (let i = 0; i < questions; i++) {
    // Not a question of a speed round: those have steps at the top instead of a number.
    await page.getByText(/^Question \d+ of 10$/).waitFor({ timeout: 60_000 });
    await page.locator('.answers button.answer:enabled').first().waitFor({ timeout: 60_000 });
    const timing = page.evaluate(
      () =>
        new Promise<{ lit: number; confirmed: number }>((resolve) => {
          let tapped = 0;
          let lit = 0;
          addEventListener('click', (event) => (tapped = event.timeStamp), {
            capture: true,
            once: true,
          });
          new MutationObserver((_, observer) => {
            if (!tapped) return;
            if (!lit && document.querySelector('.answer.chosen')) lit = performance.now() - tapped;
            if (!document.querySelector('.confirm[data-confirmed=true], .result')) return;
            observer.disconnect();
            resolve({ lit, confirmed: performance.now() - tapped });
          }).observe(document.body, { subtree: true, childList: true, attributes: true });
        }),
    );
    await sleep(500);
    await page.locator('.answers button.answer').nth(i % 4).click();
    const { lit, confirmed } = await timing;
    times['The real page, tap to lit up'].push(lit);
    times['The real page, tap to "Locked in"'].push(confirmed);
    await page.locator('.result').waitFor({ timeout: 30_000 });
  }
}

const server = await launch({
  introSeconds: 1,
  jokerSeconds: 1,
  revealSeconds: 1,
  scoresSeconds: 1,
  speedResultsSeconds: 1,
  // The real phone sits these out, and it would be waited for.
  speedLimitSeconds: 15,
});
const browser = await chromium.launch();
let failed = false;
try {
  const party = await Party.start(browser, server.url);
  const real = await party.join('Real phone');
  const phones = await Promise.all(
    Array.from({ length: TEAMS - 1 }, (_, i) =>
      TestClient.team(server.url, party.code, `Team ${i + 1}`),
    ),
  );
  await party.display.keyboard.press('Space');
  await Promise.all([...phones.map(play), playForReal(real, 30)]);
  await party.on('final');

  // Every tap is in the log, once.
  const lines = readLines(server.logOf(party.code));
  const counted = lines.filter(({ type, outcome }) => type === 'answer' && outcome === 'locked');
  const taps = new Set(counted.map(({ team, q }) => `${team} ${q}`));
  if (counted.length !== TEAMS * 30 || taps.size !== counted.length) {
    throw new Error(`${counted.length} answers in the log, for ${TEAMS * 30} tapped`);
  }

  console.log(`\n${TEAMS} teams, ${counted.length} answers, ${cpus()[0]?.model}\n`);
  console.log('| Milliseconds | Taps | p50 | p95 | Slowest |');
  console.log('|---|---|---|---|---|');
  for (const [what, all] of Object.entries(times)) {
    const sorted = all.toSorted((a, b) => a - b);
    const at = (part: number) => sorted[Math.ceil(part * sorted.length) - 1] ?? Number.NaN;
    const cells = [at(0.5), at(0.95), at(1)].map((ms) => ms.toFixed(1));
    console.log(`| ${what} | ${sorted.length} | ${cells.join(' | ')} |`);
    if (!(at(0.95) < LIMIT_MS)) failed = true;
  }
  console.log(`\n${failed ? 'Too slow: a' : 'A'}im for a p95 under ${LIMIT_MS} ms.`);
} finally {
  await browser.close();
  await server.finish();
}
process.exit(failed ? 1 : 0);
