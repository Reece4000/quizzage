// A whole game, 30 questions, two speed rounds, a picture round and a music round, with a display and
// five phones. After the space bar starts it, nobody touches the display: it runs the game by itself.
import { type Browser, expect, type Page, test, webkit } from '@playwright/test';
import type { ServerMessage } from '../../game/protocol.ts';
import { launch, type Launched } from '../launch.ts';
import { closePages, fits, Party, type Phone, rightAnswer } from '../party.ts';
import { type Wifi, wifi } from '../wifi.ts';
import { readLines, roundsOf, tally } from './tally.ts';

let server: Launched;
let safari: Browser;
let shed: Wifi;
test.beforeAll(async () => {
  server = await launch({
    introSeconds: 2,
    jokerSeconds: 3,
    revealSeconds: 3,
    scoresSeconds: 2,
    speedResultsSeconds: 2,
    speedWaitSeconds: 1,
  });
  shed = await wifi(server.url);
  safari = await webkit.launch();
});
test.afterAll(async ({ browser }) => {
  await closePages(browser);
  await safari?.close();
  await shed?.finish();
  await server?.finish();
});

/** Everything every page was sent, to look for secrets in afterwards. */
interface Heard {
  who: string;
  message: ServerMessage;
  text: string;
}

test('a whole game, run by the display', async ({ browser }) => {
  test.setTimeout(700_000);
  const heard: Heard[] = [];
  const problems: string[] = [];
  const meet = (page: Page, who: string) => {
    page.on('pageerror', (error) => problems.push(`${who}: ${error.message}`));
    page.on('websocket', (socket) =>
      socket.on('framereceived', ({ payload }) => {
        const text = String(payload);
        heard.push({ who, text, message: JSON.parse(text) as ServerMessage });
      }),
    );
  };

  const party = await Party.start(browser, server.url, { meet, extras: true });
  const { display } = party;
  const sprouts = await party.join('The Sprouts', 3);
  const gang = await party.join('Gran’s Gang', 1);
  const far = await party.join('Far Corner', 2, { at: shed.url });
  const elves = await party.join('Elf & Safety', 2, { on: safari });
  const late = await party.join('Yule Know', 2, { on: safari });
  const phones = [sprouts, gang, far, elves, late];
  for (const phone of phones) await expect(party.row(phone.name)).toBeVisible();

  await display.keyboard.press('Space');
  for (const round of ['1', 'picture', 'speed 1', '2', 'music', 'speed 2', '3']) {
    await party.on('intro');
    if (round.startsWith('speed')) {
      await speedRound(party, Number(round.slice(6)));
      continue;
    }
    const questions = round === 'picture' || round === 'music' ? 6 : 10;
    for (let n = 1; n <= questions; n++) await question(party, phones, round, n, questions);
    if (round !== '3') await party.on('scores');
  }
  await party.on('final');

  // What people see at the end is what the log says happened.
  const lines = readLines(server.logOf(party.code));
  const scores = tally(lines);
  const best = Math.max(...Object.values(scores));
  for (const phone of phones) {
    const score = scores[phone.name] ?? Number.NaN;
    const shown = `${score}`.replace('-', '−');
    await expect(phone.page.locator('.message')).toContainText(`${shown} points`);
    if (score === best) {
      await expect(phone.page.getByRole('heading', { name: /You won/ })).toBeVisible();
      await expect(display.locator('.winner')).toContainText(phone.name);
    }
    const place = display.locator('.podium li, .standings li', { hasText: phone.name });
    await expect(place.locator(':scope > b, .block > span')).toHaveText(
      new RegExp(`^${shown}( points)?$`),
    );
  }
  // Nobody asked for a new phase but the clock, once the space bar had started it.
  expect(lines.filter(({ type }) => type === 'next')).toHaveLength(1);
  expect(lines.filter(({ type, outcome }) => type === 'joker' && outcome === 'played')).toHaveLength(11);

  noSecrets(heard, roundsOf(lines));
  expect(new Set(heard.map(({ who }) => who)).size).toBe(6);
  expect(problems).toEqual([]);
});

/** Who plays what before a question, by round and number. */
const JOKERS: Record<string, [team: number, joker: string, target?: number][]> = {
  '1.2': [[0, 'Double']],
  '1.4': [
    [1, 'Thief', 0],
    [3, 'Block', 4],
  ],
  '1.6': [[4, '50/50']],
  '2.3': [
    [0, 'Thief', 3],
    [3, 'Double'],
  ],
  'picture.2': [
    [1, 'Double'],
    [3, 'Thief', 1],
  ],
  'music.4': [[2, '50/50']],
  '3.1': [
    [2, 'Block', 1],
    [1, 'Thief', 2],
  ],
};

async function question(
  party: Party,
  phones: Phone[],
  round: string,
  n: number,
  questions: number,
) {
  const { display } = party;
  const key = `${round}.${n}`;
  const called = { picture: 'Picture round', music: 'Music round' }[round] ?? `Round ${round}`;
  const title = display.getByText(`${called} · Question ${n} of ${questions}`);
  await party.on('joker');
  await expect(title).toBeVisible();
  for (const [team, joker, target] of JOKERS[key] ?? []) {
    await phones[team]?.joker(joker, target === undefined ? undefined : phones[target]?.name);
  }
  await party.on('answer');
  const [sprouts, , far] = phones;
  if (key === '1.3') await sprouts?.page.reload();
  if (key === '1.5' && far) return dropped(party, phones, far);
  if (key === '2.2') await display.reload();

  const blocks = (JOKERS[key] ?? []).filter(([, joker]) => joker === 'Block');
  const blocked = new Set(blocks.map(([, , on]) => on));
  for (let i = 0; i < phones.length; i++) {
    // Someone else is first each time, and everyone is wrong now and then.
    const team = (i + n) % phones.length;
    const phone = phones[team];
    if (!phone || blocked.has(team)) continue;
    const right = (n * 2 + team * 3) % 5 !== 0;
    await phone.question.waitFor();
    await phone.answer(right);
    if (key === '1.3' && phone === sprouts) {
      // And again once it has answered: the answer is still there.
      await phone.page.reload();
      await expect(phone.page.getByText('Locked in')).toBeVisible();
      await expect(phone.page.locator('.answer.chosen')).toHaveCount(1);
    }
    if (i === 0) await expect(party.row(phone.name)).toHaveClass(/answered/);
  }
  await revealed(party, phones);
  await allFits(party, key);
  return undefined;
}

async function revealed(party: Party, phones: Phone[]) {
  const { display } = party;
  await party.on('reveal');
  const asked = await display.locator('h1.question').innerText();
  await expect(display.locator('.answers .correct')).toContainText(rightAnswer(asked));
  for (const phone of phones) await phone.page.locator('.result').waitFor();
}

/** Last, because it waits for everything to land, and by then the phones may have moved on. */
const allFits = async ({ display }: Party, key: string) =>
  expect(await fits(display), `the display fits at ${key}`).toBe(true);

/** One phone's Wi-Fi dies in the middle of a question. It taps all the same, and it counts. */
async function dropped(party: Party, phones: Phone[], far: Phone) {
  const row = party.row(far.name);
  await far.question.waitFor();
  shed.drop();
  const others = phones.filter((phone) => phone !== far);
  for (const phone of others) await phone.answer(true);
  await (await far.button(true)).click();
  await expect(far.page.getByText('Sending…')).toBeVisible();
  await expect(row).toContainText('Phone dropped');
  shed.back();
  await expect(row).not.toContainText('Phone dropped');
  await revealed(party, phones);
  await expect(far.page.getByRole('heading', { name: 'Right!' })).toBeVisible();
  await expect(far.page.getByText('5th right answer')).toBeVisible();
  await allFits(party, '1.5');
}

async function speedRound(party: Party, number: number) {
  const { display, phones } = party;
  await expect(display.getByText(`Speed round ${number}`)).toBeVisible();
  await party.on('speed');
  // They finish in this order, and the first to go gets one wrong on the way.
  const order = number === 1 ? phones : phones.toReversed();
  for (const phone of order) {
    await phone.question.waitFor();
    if (phone === order[0]) {
      await phone.stumble();
      await expect(phone.page.locator('.wait')).toBeVisible();
      await expect(phone.page.locator('.wait')).toBeHidden();
    }
    for (let i = 0; i < 5; i++) await phone.race();
  }
  await party.on('speedResults');
  for (const [i, phone] of order.entries()) {
    const jokers = i === 4 ? '1 joker' : `${5 - i} jokers`;
    await expect(phone.page.getByText(`You win ${jokers}:`)).toBeVisible();
    await expect(display.locator('.wins li').nth(i)).toContainText(phone.name);
  }
}

const MEDIA_IS_OUT = new Set(['cue', 'answer', 'reveal']);

/**
 * In anything that was sent: no question before it opens, no right answer before the reveal, and no
 * word to the display about a joker until then either.
 */
function noSecrets(heard: Heard[], rounds: ReturnType<typeof roundsOf>) {
  const seen = new Set<string>();
  // Thousands of messages, each searched for every question: far too many for an expect() each.
  const leaks = new Set<string>();
  for (const { who, text, message } of heard) {
    const where = message.t === 'view' ? `${who}, ${message.view.stage.name}` : `${who}, ${message.t}`;
    const hidden = (secret: string | undefined) => {
      if (secret && text.includes(secret)) leaks.add(`${where}: ${secret}`);
    };
    const never = (pattern: RegExp) => {
      const [found] = pattern.exec(text) ?? [];
      if (found) leaks.add(`${where}: ${found}`);
    };
    if (message.t !== 'view') {
      for (const { questions } of rounds) {
        for (const { text: words } of questions) hidden(words);
      }
      continue;
    }
    const { stage } = message.view;
    seen.add(`${message.view.role} ${stage.name}`);
    if (stage.name === 'lobby' || stage.name === 'final') continue;
    const { round, question: n } = stage.where;
    const { role } = message.view;
    const racing = stage.name === 'speed' || stage.name === 'countdown';
    const shut = racing || ['intro', 'joker', 'cue'].includes(stage.name);
    // Those the game had come to by then. A race is run on the phones, each at its own question.
    const open = stage.name === 'speed' && role === 'team' ? Infinity : shut ? n - 1 : n;
    if (role === 'screen' && ['joker', 'cue', 'answer'].includes(stage.name)) {
      never(/thief|block|double|fifty/i);
    }
    for (const [r, { questions }] of rounds.entries()) {
      for (const [i, { text: words, media }] of questions.entries()) {
        const come = r < round - 1 || (r === round - 1 && i < open);
        if (!come) hidden(JSON.stringify(words));
        if (!media) continue;
        // Where the picture is: for the display, from the moment it has to load it.
        const loading = r === round - 1 && i === n - 1 && MEDIA_IS_OUT.has(stage.name);
        if (role !== 'screen' || !loading) hidden(media.key);
        hidden(media.file);
        if (role !== 'screen' || stage.name !== 'reveal') hidden(media.credit);
      }
    }
    if (stage.name === 'reveal') continue;
    const asked = rounds[round - 1]?.questions ?? [];
    never(/"(correct|fact|earned)":|"right":(true|false)/);
    for (const { fact } of asked.slice(racing ? 0 : n - 1, racing ? undefined : n)) hidden(fact);
  }
  expect([...leaks]).toEqual([]);
  // That all of it was looked at, for phones and for the display.
  for (const role of ['team', 'screen']) {
    for (const stage of ['joker', 'cue', 'answer', 'reveal', 'speed']) expect(seen).toContain(`${role} ${stage}`);
  }
}
