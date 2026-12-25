// The server over real sockets, with a real log on disk.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import {
  appendFileSync,
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test, type TestContext } from 'node:test';
import type { ClientMessage } from '../../game/protocol.ts';
import { settingsWith } from '../../game/settings.ts';
import type { CreatedEvent } from '../../game/types.ts';
import type { HostView, ScreenView } from '../../game/views.ts';
import { type Config, networkAddresses, readConfig } from '../../server/config.ts';
import { readLog, rebuild } from '../../server/log.ts';
import { Keeper } from '../../server/keep.ts';
import { cleanName, parseMessage } from '../../server/messages.ts';
import { loadQuestions } from '../../server/questions.ts';
import { callerOf, startServer } from '../../server/server.ts';
import { report } from '../../server/story.ts';
import { TestClient } from '../client.ts';

const KEY = 'a key for tests';
const fixtures = resolve(import.meta.dirname, '../fixtures');
const scratch = mkdtempSync(join(tmpdir(), 'quizzage-test-'));
after(() => rmSync(scratch, { recursive: true, force: true }));

let folders = 0;
const config = (settings: object = {}, changes: Partial<Config> = {}): Config => ({
  port: 0,
  publicUrl: 'http://quiz.example',
  hostKey: KEY,
  google: undefined,
  questionsDir: join(fixtures, 'questions'),
  dataDir: join(scratch, `${(folders += 1)}`),
  copiesDir: undefined,
  proxies: 0,
  pagesDir: join(fixtures, 'pages'),
  settings: settingsWith(settings),
  dev: false,
  ...changes,
});

async function running(t: TestContext, using: Config) {
  const server = await startServer(using);
  let open = true;
  const close = async () => {
    if (open) await server.close();
    open = false;
  };
  t.after(close);
  return { url: `http://localhost:${server.port}`, close };
}

const logOf = (using: Config, code: string) => join(using.dataDir, 'games', `${code}.jsonl`);

/** A game with two teams, at its first question. */
async function atFirstQuestion(t: TestContext, using: Config) {
  const { url, close } = await running(t, using);
  const host = await TestClient.host(url, KEY);
  const code = host.view?.code ?? '';
  const a = await TestClient.team(url, code, 'Tinsel');
  const b = await TestClient.team(url, code, 'Baubles');
  const next = async (name: 'intro' | 'joker' | 'answer') => {
    host.send({ t: 'next', step: host.view?.step ?? -1 });
    await Promise.all([host.stage(name), a.stage(name), b.stage(name)]);
  };
  await next('intro');
  await next('joker');
  await next('answer');
  const { question } = await a.stage('answer');
  const { lines } = readLog(logOf(using, code));
  const { correct } = (lines[0] as CreatedEvent).rounds[0]?.questions[0] ?? { correct: -1 };
  return { url, close, host, code, a, b, question, correct };
}

test('two teams play a question, and the log says who answered what, in what order', async (t) => {
  const using = config();
  const { code, a, b, question, correct } = await atFirstQuestion(t, using);
  const wrong = (correct + 1) % 4;
  const second = await b.answer(question.q, wrong);
  const first = await a.answer(question.q, correct);
  assert.deepEqual([second.outcome, first.outcome], ['locked', 'locked']);
  assert.ok(second.seq < first.seq);
  const { result } = await a.stage('reveal');
  assert.equal(result.gained, 15);

  const { lines } = readLog(logOf(using, code));
  const answers = lines.filter((line) => line.type === 'answer');
  assert.deepEqual(
    answers.map(({ team, choice, seq, outcome }) => [team, choice, seq, outcome]),
    [
      [b.view?.team.id, wrong, second.seq, 'locked'],
      [a.view?.team.id, correct, first.seq, 'locked'],
    ],
  );
  const story = report(lines as [CreatedEvent, ...typeof lines]);
  assert.match(story, /Baubles: .*, wrong\n.*Tinsel: .*, right\n\s+Tinsel \+15, now 15/);
});

test('the same answer sent twice is logged once and gets the same reply', async (t) => {
  const using = config();
  const { code, a, question, correct } = await atFirstQuestion(t, using);
  const first = await a.answer(question.q, correct, 'same');
  const again = await a.answer(question.q, correct, 'same');
  assert.deepEqual(again, first);
  const { lines } = readLog(logOf(using, code));
  assert.equal(lines.filter((line) => line.type === 'answer').length, 1);
});

test('a phone that comes back is the same team, on the same screen', async (t) => {
  const { url, code, host, a, question, correct } = await atFirstQuestion(t, config());
  await a.answer(question.q, correct);
  const before = await a.until((view) => view.stage.name === 'answer' && view.stage.locked !== null);
  await a.close();
  await host.until((view) => view.teams.some((team) => team.name === 'Tinsel' && !team.here));
  const back = await TestClient.team(url, code, 'Tinsel');
  assert.deepEqual(back.view, before);
  await host.until((view) => view.teams.every((team) => team.here));
  assert.equal(host.view?.teams.length, 2);
});

test('after a restart the game is where it was, and goes on', async (t) => {
  const using = config();
  const { close, code, a, b, host, question, correct } = await atFirstQuestion(t, using);
  await a.answer(question.q, correct);
  const before = await a.until((view) => view.stage.name === 'answer' && view.stage.locked !== null);
  const [screenBefore, bBefore] = [host.view?.stage, b.view];
  await close();
  // A crash can leave half a line behind.
  appendFileSync(logOf(using, code), '{"type":"answer","team":"t2","q":"0.0","cho');

  const { url } = await running(t, using);
  const again = await TestClient.team(url, code, 'Tinsel');
  const other = await TestClient.team(url, code, 'Baubles');
  const deadline = (view: typeof before | undefined) => view?.clock?.deadline ?? 0;
  assert.ok(deadline(again.view) > deadline(before), 'the time it was down is given back');
  const still = (view: object | undefined) =>
    JSON.stringify(view).replaceAll(/"deadline":\d+/g, '"deadline"');
  assert.equal(still(again.view), still(before));
  assert.equal(still(other.view), still(bBefore));
  const master = await TestClient.host(url, KEY, code);
  assert.equal(still(master.view?.stage), still(screenBefore));

  assert.equal((await other.answer(question.q, correct)).outcome, 'locked');
  const { result } = await other.stage('reveal');
  assert.equal(result.gained, 13, 'the first answer, from before the restart, is still first');
  rebuild(readLog(logOf(using, code)).lines);
});

test('a log that was tampered with isn’t picked up, and the others are', async (t) => {
  const using = config();
  const first = await running(t, using);
  const codes = [];
  for (let i = 0; i < 2; i++) {
    const host = await TestClient.host(first.url, KEY);
    const code = host.view?.code ?? '';
    await TestClient.team(first.url, code, 'Tinsel');
    codes.push(code);
  }
  await first.close();
  const [bad = '', good = ''] = codes;
  const lines = readFileSync(logOf(using, bad), 'utf8').split('\n');
  writeFileSync(logOf(using, bad), [lines[0], lines[1]?.replace('"seq":2', '"seq":3'), ''].join('\n'));
  t.mock.method(console, 'error', () => {});
  const { url } = await running(t, using);
  await TestClient.host(url, KEY, good);
  const refused = await TestClient.open(url, { t: 'hello', role: 'screen', code: bad });
  assert.deepEqual(await refused.next(() => true), { t: 'refused', why: 'no-game' });
});

test('creating and running a game needs the key', async (t) => {
  const { url } = await running(t, config());
  const host = await TestClient.host(url, KEY);
  const code = host.view?.code ?? '';
  const wrong = await TestClient.open(url, { t: 'hello', role: 'host', key: 'guess', code });
  assert.deepEqual(await wrong.next(() => true), { t: 'refused', why: 'wrong-key' });

  // A team, and the big screen, asking for what only the quiz master may do.
  const team = await TestClient.team(url, code, 'Tinsel');
  const screen = await TestClient.screen(url, code);
  const step = host.view?.step ?? -1;
  for (const client of [team, screen]) {
    client.send({ t: 'next', step });
    client.send({ t: 'pause', on: true });
    client.send({ t: 'remove', team: team.view?.team.id ?? '' });
    client.send({ t: 'create' });
    client.send({ t: 'hello', role: 'host', key: KEY, code });
    client.send({ t: 'ping', c: 1 });
    await client.next((m) => m.t === 'pong');
  }
  const now = await TestClient.host(url, KEY, code);
  assert.equal(now.view?.stage.name, 'lobby');
  assert.equal(now.view?.teams.length, 1);
  assert.equal(screen.view?.runs, false);
  assert.ok(!team.received.join().includes('"host"'));
  for (const text of [...team.received, ...screen.received]) assert.ok(!text.includes(KEY));
});

test('the shared display runs a game by itself: start, pause, take a team out', async (t) => {
  const { url } = await running(
    t,
    config({ introSeconds: 1, jokerSeconds: 1, answerSeconds: 1, revealSeconds: 1 }),
  );
  const hello = { t: 'hello', role: 'screen', key: KEY } as const;
  const display = await TestClient.open<ScreenView>(url, hello);
  await display.next((m) => m.t === 'home');
  display.send({ t: 'create' });
  const { code, runs, step } = await display.until(() => true);
  assert.equal(runs, true);
  const a = await TestClient.team(url, code, 'Tinsel');
  const b = await TestClient.team(url, code, 'Baubles');
  await display.until((view) => view.teams.length === 2 && view.teams.every((team) => team.here));

  display.send({ t: 'next', step });
  // From here on nobody presses anything.
  for (const stage of ['intro', 'joker', 'answer', 'reveal', 'joker'] as const) {
    await display.stage(stage);
  }
  display.send({ t: 'pause', on: true });
  await a.until((view) => view.clock?.stoppedAt !== null);
  assert.ok(Date.now() < (display.view?.clock?.deadline ?? 0) + 1000);

  await b.close();
  const { teams } = await display.until((view) => view.teams.some((team) => !team.here));
  const gone = teams.find((team) => !team.here);
  assert.equal(gone?.name, 'Baubles');
  display.send({ t: 'remove', team: gone?.id ?? '' });
  await display.until((view) => view.teams.length === 1);

  const closed = new Promise((done) => a.socket.once('close', done));
  display.send({ t: 'remove', team: a.view?.team.id ?? '' });
  assert.deepEqual(await a.next((m) => m.t === 'refused'), { t: 'refused', why: 'removed' });
  assert.equal(await closed, 4000);
  // The same phone can join again, as a new team.
  const again = await TestClient.team(url, code, 'Tinsel');
  assert.notEqual(again.view?.team.id, a.view?.team.id);

  display.send({ t: 'pause', on: false });
  await display.until((view) => view.clock?.stoppedAt === null);
});

test('guessing the key is cut short', async (t) => {
  const { url } = await running(t, config());
  const guess = async (key: string) => {
    const client = await TestClient.open(url, { t: 'hello', role: 'host', key });
    const reply = await client.next(() => true);
    return reply.t === 'refused' ? reply.why : reply.t;
  };
  for (let i = 0; i < 10; i++) assert.equal(await guess(`guess ${i}`), 'wrong-key');
  assert.equal(await guess(KEY), 'too-many-tries');
});

test('joining twice on a bad connection is one team', async (t) => {
  const { url } = await running(t, config());
  const host = await TestClient.host(url, KEY);
  const code = host.view?.code ?? '';
  const token = 'one-secret-of-one-phone-';
  const twice = await Promise.all([
    TestClient.team(url, code, 'Tinsel', token),
    TestClient.team(url, code, 'Tinsel', token),
  ]);
  const [one, two] = twice.map((client) => client.view?.team.id);
  assert.equal(one, two);
  await host.until((view) => view.teams.length > 0);
  assert.equal(host.view?.teams.length, 1);
});

test('the clock ends a question by itself', async (t) => {
  const { a, question, correct } = await atFirstQuestion(t, config({ answerSeconds: 1 }));
  const deadline = a.view?.clock?.deadline ?? Infinity;
  await a.stage('reveal');
  const reply = await a.answer(question.q, correct);
  assert.equal(reply.outcome, 'late');
  a.send({ t: 'ping', c: 7 });
  const pong = await a.next((m) => m.t === 'pong');
  assert.ok(pong.t === 'pong' && pong.c === 7 && pong.now >= deadline);
});

test('nonsense is ignored, and a flood is cut off', async (t) => {
  const { url } = await running(t, config());
  const host = await TestClient.host(url, KEY);
  const client = await TestClient.team(url, host.view?.code ?? '', 'Tinsel');
  for (const text of ['', '{', '[]', 'null', '7', '{"t":"nothing"}', '{"t":"answer"}']) {
    client.send(text);
  }
  client.send({ t: 'ping', c: 1 });
  await client.next((m) => m.t === 'pong');
  const closed = new Promise((done) => client.socket.once('close', done));
  for (let i = 0; i < 60; i++) client.send({ t: 'ping', c: i });
  assert.equal(await closed, 4001);
  assert.equal(host.view?.stage.name, 'lobby');
});

test('without enough questions, the quiz master is told', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { url } = await running(t, config({}, { questionsDir: join(scratch, 'nowhere') }));
  const host = await TestClient.open(url, { t: 'hello', role: 'host', key: KEY });
  await host.next((m) => m.t === 'home');
  host.send({ t: 'create' });
  const reply = await host.next(() => true);
  assert.ok(reply.t === 'problem' && /enough questions/.test(reply.text));
});

test('a quiz about a set has only its questions, and everyone is told which set', async (t) => {
  const using = config({ questionsPerRound: 5 });
  const { url } = await running(t, using);
  const host = await TestClient.open<HostView>(url, { t: 'hello', role: 'host', key: KEY });
  const home = await host.next((m) => m.t === 'home');
  assert.deepEqual(home.t === 'home' && home.sets, [
    { id: 'everything', name: 'Everything', emoji: '🎁', enough: true, extras: ['picture', 'music'] },
    { id: 'christmas', name: 'Christmas', emoji: '🎄', enough: true, extras: [] },
    { id: 'winter', name: 'Winter', emoji: '⛄', enough: false, extras: [] },
  ]);

  const refusal = async (set: string) => {
    host.send({ t: 'create', set });
    const reply = await host.next(() => true);
    return reply.t === 'problem' ? reply.text : reply.t;
  };
  assert.match(await refusal('winter'), /enough questions/);
  assert.match(await refusal('easter'), /isn’t there any more/);
  assert.deepEqual(readdirSync(join(using.dataDir, 'games')), [], 'and no game was started');

  host.send({ t: 'create', name: 'The Jolly Robin', set: 'christmas' });
  const { code, name, set } = await host.until(() => true);
  const christmas = { id: 'christmas', name: 'Christmas', emoji: '🎄' };
  assert.deepEqual([name, set], ['The Jolly Robin', christmas]);
  const token = 'token-of-Tinsel-'.padEnd(24, 'x');
  const phone = await TestClient.open(url, { t: 'hello', role: 'team', code, token });
  const who = await phone.next((m) => m.t === 'who');
  assert.deepEqual(who.t === 'who' && who.set, christmas);

  const { lines } = readLog(logOf(using, code));
  assert.deepEqual(rebuild(lines).set, christmas);
  const asked = (lines[0] as CreatedEvent).rounds.flatMap((round) => round.questions);
  assert.ok(asked.length > 25);
  for (const { id, category } of asked) assert.ok(['christmas', 'winter'].includes(category), id);
});

test('a set added to the file by hand is there on the next visit', async (t) => {
  const questionsDir = join(mkdtempSync(join(scratch, 'sets-')), 'questions');
  cpSync(join(fixtures, 'questions'), questionsDir, { recursive: true });
  const { url } = await running(t, config({}, { questionsDir }));
  const offered = async () => {
    const host = await TestClient.open(url, { t: 'hello', role: 'host', key: KEY });
    const home = await host.next((m) => m.t === 'home');
    return home.t === 'home' ? home.sets.map(({ id, enough }) => `${id} ${enough}`) : [];
  };
  assert.deepEqual(await offered(), ['everything true', 'christmas false', 'winter false']);
  const all = ['christmas', 'winter', 'everything-else'];
  const mine = [{ id: 'mine', name: 'Mine', emoji: '⭐', categories: all }];
  writeFileSync(join(questionsDir, 'sets', 'sets.json'), JSON.stringify(mine));
  assert.deepEqual(await offered(), ['everything true', 'mine true']);
  // Without the file there is only Everything, and that's not a mistake.
  t.mock.method(console, 'warn', () => assert.fail('nothing is wrong'));
  rmSync(join(questionsDir, 'sets'), { recursive: true });
  assert.deepEqual(await offered(), ['everything true']);
});

test('the pages: the app for its own addresses, and nothing else', async (t) => {
  const { url } = await running(t, config());
  for (const path of ['/', '/host', '/screen/BCDF', '/BCDF']) {
    const response = await fetch(url + path);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), /<title>pages/);
  }
  for (const path of ['/data/host-key.txt', '/..%2f..%2fpackage.json', '/missing.js']) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
  assert.equal((await fetch(url, { method: 'POST' })).status, 405);
});

test('a bad question is left out, and the rest are used', () => {
  const dir = mkdtempSync(join(scratch, 'bank-'));
  const good = (id: string) => ({
    id,
    category: 'x',
    difficulty: 1,
    question: `${id}?`,
    correct: 'a',
    wrong: ['b', 'c', 'd'],
  });
  writeFileSync(join(dir, 'a.json'), JSON.stringify([good('1'), { ...good('2'), wrong: [] }, good('3')]));
  writeFileSync(join(dir, 'b.json'), JSON.stringify([good('1'), good('4')]));
  writeFileSync(join(dir, 'c.json'), '[');
  writeFileSync(join(dir, 'd.json'), '{}');
  writeFileSync(join(dir, 'README.md'), 'Not a question');
  const { questions, problems } = loadQuestions(dir);
  assert.deepEqual(
    questions.map((question) => question.id),
    ['1', '3', '4'],
  );
  assert.equal(problems.length, 4);
});

test('the address in the QR code is the one phones can reach', () => {
  const at = (address: string, internal = false, family = 'IPv4') =>
    ({ address, internal, family }) as never;
  assert.deepEqual(
    networkAddresses({
      lo0: [at('127.0.0.1', true)],
      bridge100: [at('192.168.64.1')],
      utun4: [at('10.8.0.2')],
      en5: [at('169.254.3.4')],
      en0: [at('fe80::1', false, 'IPv6'), at('192.168.1.20')],
    }),
    ['192.168.1.20', '192.168.64.1', '10.8.0.2'],
  );
  assert.equal(readConfig({ QUIZZAGE_URL: 'https://quiz.example/' }).publicUrl, 'https://quiz.example');
  assert.throws(() => readConfig({ QUIZZAGE_SETTINGS: '{"jokerSecond":5}' }), /jokerSecond/);
  assert.throws(() => readConfig({ PORT: 'x' }), /PORT/);
});

test('names are tidied', () => {
  assert.equal(cleanName('  The \n  Elves '), 'The Elves');
  assert.equal(cleanName('\u202eevil'), 'evil');
  assert.equal(cleanName('\u200b \u2066'), '');
  assert.equal(cleanName('x'.repeat(50)).length, 20);
  assert.equal(cleanName('x'.repeat(50), 28).length, 28);
  assert.equal(cleanName('👨‍👩‍👧 Smiths'), '👨‍👩‍👧 Smiths');
});

test('only messages in the right shape get through', () => {
  const parse = (message: object) => parseMessage(JSON.stringify(message));
  const good: ClientMessage[] = [
    { t: 'hello', role: 'team', code: 'BCDF', token: 'x'.repeat(24) },
    { t: 'hello', role: 'host', key: 'k', code: 'BCDF' },
    { t: 'join', name: 'Elves', people: 3 },
    { t: 'joker', q: '0.1', joker: 'thief', target: 't2' },
    { t: 'answer', q: '0.1', choice: 3, tap: 'x' },
    { t: 'next', step: 4 },
    { t: 'pause', on: false },
    { t: 'remove', team: 't2' },
    { t: 'hello', role: 'screen', code: 'BCDF' },
    { t: 'hello', role: 'screen', key: 'k' },
    { t: 'hello', role: 'screen' },
    { t: 'hello', role: 'host' },
    { t: 'create' },
    { t: 'create', name: 'The Jolly Robin', set: 'christmas' },
    { t: 'create', picture: true, music: true },
    { t: 'shown', step: 4 },
  ];
  for (const message of good) assert.deepEqual(parse(message), message);
  for (const message of [
    { t: 'hello', role: 'team', code: '../x', token: 'x'.repeat(24) },
    { t: 'hello', role: 'team', code: 'BCDF', token: 'short' },
    { t: 'join', name: '   ', people: 1 },
    { t: 'joker', q: '0.1', joker: 'bomb' },
    { t: 'joker', q: '0.1', joker: 'thief', target: 7 },
    { t: 'answer', q: '0.1', choice: '3', tap: 'x' },
    { t: 'answer', q: '0.1', choice: 3 },
    { t: 'next' },
    { t: 'pause', on: 1 },
    { t: 'remove' },
    { t: 'create', set: 7 },
    { t: 'shown' },
  ]) {
    assert.equal(parse(message), undefined, JSON.stringify(message));
  }
});

/** A second folder for the logs, which can go out of reach, and come back. */
function copies() {
  const copiesDir = mkdtempSync(join(scratch, 'copies-'));
  const away = `${copiesDir}-away`;
  return {
    copiesDir,
    path: (code: string) => join(copiesDir, `${code}.jsonl`),
    lose: () => renameSync(copiesDir, away),
    findAgain: () => renameSync(away, copiesDir),
  };
}

test('a game goes on when its server is gone, disk and all', async (t) => {
  const { copiesDir, path } = copies();
  const using = config({}, { copiesDir });
  const { close, code, a: phone, question, correct } = await atFirstQuestion(t, using);
  const copy = () => readFileSync(path(code), 'utf8');
  // Phones call back at once, so the copy has to be there by the time they hear.
  const atHangUp = once(phone.socket, 'close').then(copy);
  await close();
  assert.equal(await atHangUp, readFileSync(logOf(using, code), 'utf8'));

  // Another computer, with an empty disk. An old game stays where it is.
  writeFileSync(path('BBBB'), 'old');
  utimesSync(path('BBBB'), 0, 0);
  const { url } = await running(t, config({}, { copiesDir }));
  const master = await TestClient.open(url, { t: 'hello', role: 'host', key: KEY });
  const home = await master.next((m) => m.t === 'home');
  assert.deepEqual(home.t === 'home' && home.games.map((game) => game.code), [code]);
  const a = await TestClient.team(url, code, 'Tinsel');
  await a.stage('answer');
  assert.equal((await a.answer(question.q, correct)).outcome, 'locked');
});

test('a new server that was up before the old one stopped still has all of it', async (t) => {
  const { copiesDir } = copies();
  const old = await atFirstQuestion(t, config({}, { copiesDir }));
  const { url } = await running(t, config({}, { copiesDir }));
  // The quiz master looks at the list on the new one, while the game goes on on the old one.
  const master = await TestClient.open(url, { t: 'hello', role: 'host', key: KEY });
  await master.next((m) => m.t === 'home');
  await old.a.answer(old.question.q, old.correct);
  await old.close();

  // Everyone calls back at once.
  const [a, b] = await Promise.all([
    TestClient.team(url, old.code, 'Tinsel'),
    TestClient.team(url, old.code, 'Baubles'),
  ]);
  const { locked } = await a.stage('answer');
  assert.equal(locked, old.correct);
  assert.equal((await b.answer(old.question.q, old.correct)).outcome, 'locked');
  assert.equal((await b.stage('reveal')).result.gained, 13);
});

test('a phone that asks while the copies are out of reach is told to call back', async (t) => {
  const { copiesDir, lose, findAgain } = copies();
  t.mock.method(console, 'error', () => {});
  const { close, code } = await atFirstQuestion(t, config({}, { copiesDir }));
  await close();
  const { url } = await running(t, config({}, { copiesDir }));
  lose();
  const token = 'token-of-Tinsel-'.padEnd(24, 'x');
  const phone = await TestClient.open(url, { t: 'hello', role: 'team', code, token });
  await once(phone.socket, 'close');
  assert.deepEqual(phone.received, [], 'not that there is no such game');
  findAgain();
  await (await TestClient.team(url, code, 'Tinsel')).stage('answer');
});

test('when the copies are out of reach the game doesn’t notice, and they are made later', async (t) => {
  const { copiesDir, path, lose, findAgain } = copies();
  const dir = mkdtempSync(join(scratch, 'keep-'));
  t.mock.method(console, 'error', () => {});
  const keeper = new Keeper(copiesDir, dir);
  writeFileSync(join(dir, 'BCDF.jsonl'), 'one line');
  lose();
  keeper.changed('BCDF.jsonl');
  await keeper.save();
  findAgain();
  assert.equal(existsSync(path('BCDF')), false);
  await keeper.close();
  assert.equal(readFileSync(path('BCDF'), 'utf8'), 'one line');
});

test('a phone that is back within a moment was never gone', async (t) => {
  const { url, host, code, a } = await atFirstQuestion(t, config());
  const seen = host.received.length;
  a.socket.terminate();
  const back = await TestClient.team(url, code, 'Tinsel');
  await back.stage('answer');
  // Something else that everyone hears of, after it.
  host.send({ t: 'pause', on: true });
  await host.until((view) => typeof view.clock?.stoppedAt === 'number');
  assert.ok(host.received.slice(seen).every((text) => !text.includes('"here":false')));
});

test('the address of a caller is the one our own host wrote down', () => {
  const request = (forwarded?: string) =>
    ({
      socket: { remoteAddress: '10.0.0.1' },
      headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
    }) as unknown as IncomingMessage;
  assert.equal(callerOf(request('1.1.1.1'), 0), '10.0.0.1', 'on a laptop anyone could write it');
  assert.equal(callerOf(request('made up, 203.0.113.7'), 1), '203.0.113.7');
  assert.equal(callerOf(request(), 1), '10.0.0.1');
});

test('whether anyone is playing, for whoever wants to update the server', async (t) => {
  const { url, host, a, b } = await atFirstQuestion(t, config());
  const inUse = async () => ((await (await fetch(`${url}/status`)).json()) as { inUse: number }).inUse;
  assert.equal(await inUse(), 1);
  for (const { socket } of [host, a, b]) socket.terminate();
  while ((await inUse()) > 0) await new Promise((done) => setImmediate(done));
});

/** A game at the picture round, with a team and a display that runs it. */
async function atPictureRound(t: TestContext, using: Config) {
  const { url, close } = await running(t, using);
  const hello = { t: 'hello', role: 'screen', key: KEY } as const;
  const display = await TestClient.open<ScreenView>(url, hello);
  await display.next((m) => m.t === 'home');
  display.send({ t: 'create', picture: true, music: true });
  const { code } = await display.until(() => true);
  const phone = await TestClient.team(url, code, 'Tinsel');
  const next = async (until: (view: ScreenView) => boolean) => {
    display.send({ t: 'next', step: display.view?.step ?? -1 });
    await display.until(until);
  };
  const kind = (view: ScreenView) => ('where' in view.stage ? view.stage.where.plan.kind : null);
  while (display.view?.stage.name !== 'joker' || kind(display.view) !== 'picture') {
    const { step } = display.view ?? { step: -1 };
    await next((view) => view.step !== step);
  }
  /** The team keeps its jokers, and the display is told where the picture is. */
  const picture = async () => {
    await phone.until((view) => view.step === display.view?.step);
    phone.send({ t: 'ready', step: phone.view?.step ?? -1 });
    const { media } = await display.stage('cue');
    return media?.src ?? 'nothing';
  };
  const again = () => TestClient.open<ScreenView>(url, { ...hello, code });
  return { url, close, code, display, phone, next, picture, again };
}

const SHORT = { questionsPerRound: 1, questionsPerSpeedRound: 1, questionsPerMediaRound: 2 };

test('the display can load the picture of the question that is open, and nobody any other', async (t) => {
  const { url, display, phone, next, picture } = await atPictureRound(t, config(SHORT));
  const src = await picture();
  const response = await fetch(url + src);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/png');
  const bytes = Buffer.from(await response.arrayBuffer());
  const files = readdirSync(join(fixtures, 'questions', 'media'));
  const file = files.find((name) =>
    bytes.equals(readFileSync(join(fixtures, 'questions', 'media', name))),
  );
  assert.match(file ?? 'none', /^colour-/);

  const [, , code = ''] = src.split('/');
  for (const path of [
    src.slice(0, -1),
    `${src}0`,
    src.replace(code, 'BBBB'),
    `/media/${code}/${file}`,
    `/media/${file}`,
    `/media/${code}/..%2f..%2fCREDITS.md`,
  ]) {
    assert.equal((await fetch(url + path)).status, 404, path);
  }
  assert.equal((await fetch(url + src, { method: 'POST' })).status, 405);

  display.send({ t: 'shown', step: display.view?.step ?? -1 });
  await display.stage('answer');
  assert.equal((await fetch(url + src)).status, 200, 'for a display that reloads');
  await next((view) => view.stage.name === 'reveal');
  await next((view) => view.stage.name === 'joker');
  assert.equal((await fetch(url + src)).status, 404, 'its question is over');
  // A phone is never told where to look, before or after.
  assert.ok(phone.received.every((text) => !text.includes('/media/')));
});

test('a question opens when the displays that run the game have its picture', async (t) => {
  const { url, code, display, phone, picture, again } = await atPictureRound(t, config(SHORT));
  const second = await again();
  const watcher = await TestClient.screen(url, code);
  await picture();
  await Promise.all([second.stage('cue'), phone.stage('cue')]);
  const { media } = await watcher.stage('cue');
  assert.equal(media, null, 'anyone may watch, so whoever does gets it no sooner than the room');

  const step = display.view?.step ?? -1;
  /** Says it has the picture of this step, and waits until the server has heard. */
  const say = async (client: TestClient<ScreenView> | typeof phone, at: number) => {
    client.send({ t: 'shown', step: at });
    client.send({ t: 'ping', c: 1 });
    await client.next((m) => m.t === 'pong');
  };
  const stage = async () => {
    // A view is sent a moment after what changed it.
    await new Promise((done) => void setTimeout(done, 60));
    return phone.view?.stage.name;
  };
  await Promise.all([say(watcher, step), say(phone, step), say(display, step - 1)]);
  assert.equal(await stage(), 'cue');
  await say(display, step);
  assert.equal(await stage(), 'cue', 'the second display is still waiting for it');
  // That one goes away, and there is nobody left to wait for.
  await second.close();
  await phone.stage('answer');
});

test('a display that only watches will do when no other is there', async (t) => {
  const { url, code, display, phone, picture } = await atPictureRound(t, config(SHORT));
  const watcher = await TestClient.screen(url, code);
  await picture();
  await display.close();
  const { stage } = await watcher.until((v) => v.stage.name === 'cue' && v.stage.media !== null);
  const media = stage.name === 'cue' ? stage.media : null;
  assert.equal(media?.kind, 'picture');
  watcher.send({ t: 'shown', step: watcher.view?.step ?? -1 });
  await phone.stage('answer');
});

test('a restart while a picture is up: the display finds it at the same address', async (t) => {
  const using = config(SHORT);
  const { close, code, display, picture } = await atPictureRound(t, using);
  const src = await picture();
  await close();
  const { url } = await running(t, using);
  // The page may ask for it before its line is back up.
  assert.equal((await fetch(url + src)).status, 200);
  const back = await TestClient.open<ScreenView>(url, { t: 'hello', role: 'screen', key: KEY, code });
  assert.equal((await back.stage('cue')).media?.src, src);
  back.send({ t: 'shown', step: display.view?.step ?? -1 });
  await back.stage('answer');
});

test('a question whose file or credit is missing is left out', async (t) => {
  const questionsDir = join(mkdtempSync(join(scratch, 'media-')), 'questions');
  cpSync(join(fixtures, 'questions'), questionsDir, { recursive: true });
  const media = () => loadQuestions(questionsDir).questions.filter((q) => q.picture ?? q.music);
  assert.equal(media().length, 12);
  const red = media().find((q) => q.picture === 'colour-red.png');
  assert.equal(red?.credit, 'A Painter, CC BY-SA 4.0');
  assert.ok(!('credit' in (media().find((q) => q.picture === 'colour-blue.png') ?? {})));

  rmSync(join(questionsDir, 'media', 'colour-red.png'));
  const credits = join(questionsDir, 'CREDITS.md');
  writeFileSync(credits, readFileSync(credits, 'utf8').replace(/^.*note-low\.mp3.*\n/m, ''));
  const { problems } = loadQuestions(questionsDir);
  assert.deepEqual(
    problems.map((problem) => problem.replace(/^.*: /, '')),
    ['colour-red.png isn’t in the media folder', 'note-low.mp3 isn’t in CREDITS.md'],
  );
  // Five of each are too few for a round, and whoever sets up a quiz hears it there.
  t.mock.method(console, 'warn', () => {});
  const { url } = await running(t, config({}, { questionsDir }));
  const host = await TestClient.open(url, { t: 'hello', role: 'host', key: KEY });
  const home = await host.next((m) => m.t === 'home');
  assert.deepEqual(home.t === 'home' && home.sets[0]?.extras, []);
  host.send({ t: 'create', picture: true });
  const reply = await host.next(() => true);
  assert.ok(reply.t === 'problem' && /for a picture round/.test(reply.text));
});
