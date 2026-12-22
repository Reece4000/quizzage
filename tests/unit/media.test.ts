// Picture rounds and music rounds: how they fit in a game, and that nothing about a picture or a clip
// gets out before its time, or to a phone at all.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGame, step } from '../../game/engine.ts';
import { creditLine, LICENCES, readCredits } from '../../game/credits.ts';
import { momentsBetween } from '../../game/moments.ts';
import { hasRound, makesAGame, NotEnoughQuestions, pickRounds, problemWith } from '../../game/pick.ts';
import { DEFAULT_SETTINGS, settingsWith, withMediaRounds } from '../../game/settings.ts';
import type { CreatedEvent, Game, GameEvent } from '../../game/types.ts';
import { hostView, openMedia, screenView, teamView } from '../../game/views.ts';
import { ruleOf } from '../../game/words.ts';
import { allRounds, bank, bankWithMedia, seeded, Table } from './helpers.ts';

const everything = withMediaRounds(DEFAULT_SETTINGS, ['picture', 'music']);
const kinds = (settings: typeof DEFAULT_SETTINGS) => settings.rounds.map(({ kind }) => kind);

test('the order of a game, with both rounds, either or neither', () => {
  assert.deepEqual(kinds(everything), [
    'round', 'picture', 'speed', 'round', 'music', 'speed', 'round',
  ]);
  assert.deepEqual(kinds(withMediaRounds(DEFAULT_SETTINGS, ['music'])), [
    'round', 'speed', 'round', 'music', 'speed', 'round',
  ]);
  assert.deepEqual(withMediaRounds(DEFAULT_SETTINGS, []), DEFAULT_SETTINGS);
});

test('over many games: 6 of each, rising, and never in another round', () => {
  for (let seed = 0; seed < 30; seed++) {
    const rounds = pickRounds(bankWithMedia(), everything, seeded(seed));
    for (const { kind, questions } of rounds) {
      const extra = kind === 'picture' || kind === 'music';
      for (const { media } of questions) assert.equal(media?.kind, extra ? kind : undefined);
      if (!extra) continue;
      assert.deepEqual(questions.map(({ difficulty }) => difficulty), [1, 1, 2, 3, 4, 5]);
    }
    const ids = rounds.flatMap(({ questions }) => questions.map(({ id }) => id));
    assert.equal(new Set(ids).size, ids.length);
  }
});

test('a game without them never asks about a picture or a clip, however many there are', () => {
  const rounds = pickRounds(bankWithMedia(50), DEFAULT_SETTINGS, seeded(1));
  assert.ok(rounds.every(({ questions }) => questions.every(({ media }) => !media)));
  // And they don't make up for ordinary ones that are missing.
  const onlyMedia = bankWithMedia(200).filter((q) => q.picture ?? q.music);
  assert.ok(!makesAGame(onlyMedia, DEFAULT_SETTINGS));
});

test('what a picture or a clip is about is not asked again in words', () => {
  // Every picture and clip is about the same thing as some ordinary question.
  const pageOf = (id: string) => `https://example.org/${id.replace(/^\D+/, '')}`;
  const about = bankWithMedia(6).map((q) => ({ ...q, source: pageOf(q.id) }));
  const pages = new Map(about.map(({ id, source }) => [id, source]));
  for (let seed = 0; seed < 30; seed++) {
    const rounds = pickRounds(about, everything, seeded(seed));
    const ofKind = (extra: boolean) =>
      rounds
        .flatMap(({ questions }) => questions)
        .filter(({ media }) => Boolean(media) === extra)
        .map(({ id }) => pages.get(id) ?? '');
    const shown = new Set(ofKind(true));
    assert.deepEqual(ofKind(false).filter((page) => shown.has(page)), []);
  }
});

test('but it is, rather than have no game', () => {
  const same = bankWithMedia(6).map((q) => ({ ...q, source: 'https://example.org/the-same' }));
  assert.ok(makesAGame(same, everything));
});

test('with too few there is no round, and asking for one says so', () => {
  assert.ok(hasRound(bankWithMedia(6), 'music', DEFAULT_SETTINGS));
  assert.ok(!hasRound(bankWithMedia(5), 'music', DEFAULT_SETTINGS));
  assert.ok(!hasRound(bank(), 'picture', DEFAULT_SETTINGS));
  assert.throws(
    () => pickRounds(bankWithMedia(5), everything, seeded(1)),
    (error) => error instanceof NotEnoughQuestions && /for a picture round/.test(error.message),
  );
});

test('the address of a file is new in each game, and says nothing', () => {
  const keys = new Set<string>();
  for (let seed = 0; seed < 5; seed++) {
    for (const { questions } of pickRounds(bankWithMedia(), everything, seeded(seed))) {
      for (const { media } of questions) {
        if (!media) continue;
        assert.match(media.key, /^[0-9a-f]{32}$/);
        keys.add(media.key);
      }
    }
  }
  assert.equal(keys.size, 5 * 12);
});

/** At the first question of the picture round, with two teams. */
const atPicture = () => {
  const table = new Table(allRounds()).join('a', 'b');
  while (table.game.phase.name !== 'joker' || table.game.phase.round !== 1) table.next();
  return table;
};
const shown = (table: Table) => table.send({ type: 'shown', step: table.game.step }).outcome;

test('the clock starts when the room can see it, not while it loads', () => {
  const table = atPicture();
  table.ready('a', 'b');
  assert.equal(table.phase('cue').round, 1);
  table.wait(3000);
  // Nobody can answer what they can't see.
  assert.equal(table.right('a'), 'ignored');
  assert.equal(shown(table), 'ok');
  const { startedAt, deadline } = table.phase('answer');
  assert.deepEqual([startedAt, deadline], [table.at, table.at + 20_000]);
  table.wait(1500);
  table.right('a');
  assert.equal(table.phase('answer').answers[0]?.ms, 1500);
  // Said again, by a second display: too late to matter.
  assert.equal(shown(table), 'ignored');
});

test('jokers count, and it scores like any round', () => {
  const table = atPicture();
  table.joker('a', 'double');
  table.ready('b');
  shown(table);
  table.right('a');
  table.right('b');
  assert.deepEqual(table.gains(), [30, 13]);
});

test('a picture that never comes doesn’t stop the game', () => {
  const table = atPicture();
  table.ready('a', 'b');
  table.timeUp();
  assert.equal(table.game.phase.name, 'answer');
  // Nor does a quiz master who would rather not wait.
  const other = atPicture();
  other.ready('a', 'b');
  other.next();
  assert.equal(other.game.phase.name, 'answer');
});

test('a display that is ready during a pause doesn’t end the pause', () => {
  const table = atPicture();
  table.ready('a', 'b');
  table.send({ type: 'paused' });
  assert.equal(shown(table), 'ignored');
  table.wait(60_000);
  table.send({ type: 'unpaused' });
  assert.equal(shown(table), 'ok');
  // Nor does one that is a step behind open the next question.
  assert.equal(table.send({ type: 'shown', step: table.game.step - 1 }).outcome, 'ignored');
});

test('a team can be taken out while a picture loads, and its jokers go with it', () => {
  const table = atPicture();
  table.joker('a', 'block', 'b');
  table.ready('b');
  table.send({ type: 'removed', team: 'a' });
  assert.deepEqual(table.phase('cue').plays, []);
});

const views = (game: Game) => ({
  a: teamView(game, 'a'),
  b: teamView(game, 'b'),
  host: hostView(game, '', new Set()),
  watcher: screenView(game, '', new Set(), false, false),
  display: screenView(game, '', new Set(), true, true),
});

test('a picture or a clip goes to displays only, and not before its question', () => {
  const table = new Table(allRounds()).join('a', 'b');
  const seen = new Set<string>();
  for (;;) {
    const { game } = table;
    const { phase } = game;
    const questions = game.rounds.flatMap((round, r) =>
      round.questions.map((question, i) => ({ question, r, i })),
    );
    for (const [who, view] of Object.entries(views(game))) {
      const text = JSON.stringify(view);
      for (const { question, r, i } of questions) {
        const { media } = question;
        if (!media) continue;
        // The name of the file is a secret for good.
        assert.ok(!text.includes(media.file), `${who} was sent the name of a file`);
        const now = 'index' in phase && phase.round === r && phase.index === i;
        const over = now && phase.name === 'reveal';
        if (text.includes(media.credit ?? '?')) {
          assert.ok(over && !['a', 'b'].includes(who), `${who} was sent who made it`);
        }
        if (!text.includes(media.key)) continue;
        seen.add(`${who} ${phase.name} ${media.kind}`);
        assert.ok(now, `${who} was sent the address of another question`);
      }
      // The file itself, for anyone who has kept or guessed an address.
      for (const { question, r, i } of questions) {
        if (!question.media) continue;
        const open =
          'index' in phase && phase.round === r && phase.index === i && phase.name !== 'joker';
        assert.equal(openMedia(game, question.media.key), open ? question.media : null);
      }
    }
    if (phase.name === 'final') break;
    table.next();
  }
  const both = (what: string) => [`${what} music`, `${what} picture`];
  assert.deepEqual([...seen].toSorted(), [
    ...both('display answer'),
    ...both('display cue'),
    ...both('display reveal'),
    ...both('watcher answer'),
    ...both('watcher reveal'),
  ]);
});

test('while it loads, nobody can tell who played what, nor read the question', () => {
  const after = (joker: 'thief' | 'fifty') => {
    const table = atPicture();
    if (joker === 'thief') table.joker('a', 'thief', 'b');
    else table.joker('a', 'fifty');
    table.ready('b');
    const { game } = table;
    assert.equal(game.phase.name, 'cue');
    const { b, host, watcher, display } = views(game);
    const text = JSON.stringify(views(game));
    const { text: words, choices } = table.question('a');
    for (const secret of [words, ...choices]) assert.ok(!text.includes(secret));
    return { b, host, watcher, display };
  };
  assert.deepEqual(after('thief'), after('fifty'));
});

test('the display knows that a tune has the room to itself', () => {
  const table = new Table(allRounds()).join('a');
  const opened: boolean[] = [];
  let last = screenView(table.game, '', new Set(), true);
  while (table.game.phase.name !== 'final') {
    table.next();
    const now = screenView(table.game, '', new Set(), true);
    for (const moment of momentsBetween(last, now)) {
      if (moment.name === 'question-opened') opened.push(moment.clip);
    }
    last = now;
  }
  assert.equal(opened.length, 42);
  assert.equal(opened.filter(Boolean).length, 6);
});

test('a log plays back to the same game, and one from before there were pictures does too', () => {
  const table = atPicture();
  table.ready('a', 'b');
  shown(table);
  table.right('a');
  const replay = ([first, ...rest]: Table['log']) =>
    rest.reduce(
      (game, event) => step(game, event as GameEvent).game,
      createGame(first as CreatedEvent),
    );
  assert.deepEqual(replay(table.log), table.game);

  const old = new Table().join('a', 'b').to('answer');
  old.right('a');
  const [created, ...events] = old.log as [CreatedEvent, ...GameEvent[]];
  const { mediaRounds: _, questionsPerMediaRound: __, cueSeconds, ...before } = created.settings;
  const settings = before as typeof created.settings;
  const game = replay([{ ...created, settings }, ...events]);
  assert.deepEqual(game, old.game);
  assert.equal(game.settings.cueSeconds, cueSeconds);
});

test('the rule says where to look and listen', () => {
  const rule = (i: number) => ruleOf(everything.rounds[i] ?? { kind: 'speed', name: '', jokers: [] }, 6);
  assert.match(rule(1), /^Every question has a picture on the big screen\. Every right answer scores/);
  assert.match(rule(4), /^Every question has a clip to listen to/);
  assert.match(rule(0), /^Every right answer scores/);
});

test('settings for these rounds are checked', () => {
  assert.equal(settingsWith({ questionsPerMediaRound: 3 }).questionsPerMediaRound, 3);
  assert.throws(() => settingsWith({ questionsPerMediaRound: 0 }), /can't be 0/);
  assert.throws(() => settingsWith({ mediaRounds: { picture: {} } }), /can't be/);
});

test('a question names one file, by a name that leads nowhere else', () => {
  const [good] = bank(1);
  assert.equal(problemWith({ ...good, picture: 'a-robin-2.jpg' }), undefined);
  assert.equal(problemWith({ ...good, music: 'bells.mp3' }), undefined);
  for (const picture of ['', 7, 'Robin.jpg', '../secret.jpg', 'a/b.jpg', 'robin.svg', 'robin.mp3']) {
    assert.match(problemWith({ ...good, picture }) ?? 'no problem', /"picture" must be the name/);
  }
  assert.match(problemWith({ ...good, music: 'robin.jpg' }) ?? 'no problem', /"music" must be/);
  assert.match(problemWith({ ...good, picture: 'a.jpg', music: 'a.mp3' }) ?? '', /both/);
});

test('credits are read from the page people read', () => {
  const page = [
    '| File | What it is | By | Licence | Changed |',
    '| --- | --- | --- | --- | --- |',
    '| robin.jpg | [A robin](https://example.org/a_(b)) | Jane \\| Co | [CC BY-SA 4.0](https://x.org) | |',
    '| bells.mp3 | [Bells](https://example.org/bells) | A band | Public domain | |',
    '| 026, 027 | something else in the file |',
  ].join('\n');
  const credits = readCredits(page);
  assert.deepEqual([...credits.keys()], ['robin.jpg', 'bells.mp3']);
  const robin = credits.get('robin.jpg');
  assert.equal(robin?.page, 'https://example.org/a_(b)');
  assert.equal(robin && creditLine(robin), 'Jane | Co, CC BY-SA 4.0');
  const bells = credits.get('bells.mp3');
  assert.equal(bells && creditLine(bells), undefined, 'this one asks for nothing');
  for (const fine of ['Public domain', 'CC0', 'Our own', 'CC BY 2.0', 'CC BY-SA 3.0 DE']) {
    assert.match(fine, LICENCES);
  }
  for (const not of ['CC BY-NC 4.0', 'CC BY-ND 4.0', 'Fair use', '']) assert.doesNotMatch(not, LICENCES);
});
