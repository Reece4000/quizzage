import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGame } from '../../game/engine.ts';
import { makesAGame, pickRounds, questionsIn } from '../../game/pick.ts';
import { DEFAULT_SETTINGS } from '../../game/settings.ts';
import { readSets } from '../../game/sets.ts';
import { loadQuestions } from '../../server/questions.ts';
import { bank, seeded } from './helpers.ts';

const CATEGORIES = ['carols', 'films', 'food', 'snow'];
const read = (sets: unknown) => readSets(JSON.stringify(sets), CATEGORIES);
const good = { id: 'songs', name: 'Songs', emoji: '🎸', categories: ['carols'] };

test('Everything comes first and has every category, and then the sets in the file', () => {
  const { sets, problems } = read([good, { ...good, id: 'cold', categories: ['snow', 'carols'] }]);
  assert.deepEqual(problems, []);
  assert.deepEqual(
    sets.map(({ id, categories }) => [id, categories]),
    [
      ['everything', CATEGORIES],
      ['songs', ['carols']],
      ['cold', ['snow', 'carols']],
    ],
  );
});

test('a set with a mistake is left out, and the others are still there', () => {
  const broken: [unknown, RegExp][] = [
    [7, /not a set/],
    [{ ...good, id: 'Film & TV' }, /"id" must be small letters/],
    [{ ...good, id: 'everything' }, /already a set/],
    [{ ...good, name: ' ' }, /"name"/],
    [{ ...good, name: 'x'.repeat(25) }, /"name"/],
    [{ ...good, emoji: undefined }, /"emoji"/],
    [{ ...good, categories: 'carols' }, /"categories"/],
    [{ ...good, categories: [] }, /"categories"/],
  ];
  for (const [set, says] of broken) {
    const { sets, problems } = read([set, { ...good, id: 'fine' }]);
    assert.deepEqual(sets.map(({ id }) => id), ['everything', 'fine']);
    assert.equal(problems.length, 1);
    assert.match(problems[0] ?? '', says);
  }
  assert.match(read([good, good]).problems[0] ?? '', /set 2: there is already a set/);
});

test('a file that can’t be read leaves Everything', () => {
  for (const file of ['[{]', '{}']) {
    const { sets, problems } = readSets(file, CATEGORIES);
    assert.deepEqual(sets.map(({ id }) => id), ['everything']);
    assert.equal(problems.length, 1);
  }
});

test('a set that names a category there isn’t goes without it, and says so', () => {
  const { sets, problems } = read([{ ...good, categories: ['carols', 'filsm'] }]);
  assert.equal(sets.length, 2);
  assert.deepEqual(problems, ['songs: there is no category "filsm"']);
});

test('whether a set makes a whole game', () => {
  assert.ok(makesAGame(bank(), DEFAULT_SETTINGS));
  // Three rounds of 10, and two speed rounds of 5.
  assert.ok(makesAGame(bank(40), DEFAULT_SETTINGS));
  assert.ok(!makesAGame(bank(39), DEFAULT_SETTINGS));
  assert.ok(!makesAGame([], DEFAULT_SETTINGS));
});

test('every real set makes whole games, with only its own questions, speed rounds too', () => {
  const { questions, sets, problems } = loadQuestions(
    new URL('../../questions', import.meta.url).pathname,
  );
  assert.deepEqual(problems, []);
  assert.ok(sets.length > 1);
  for (const set of sets) {
    const own = questionsIn(questions, set);
    assert.ok(makesAGame(own, DEFAULT_SETTINGS), set.id);
    for (let seed = 0; seed < 20; seed++) {
      const rounds = pickRounds(own, DEFAULT_SETTINGS, seeded(seed));
      const drawn = rounds.flatMap((round) => round.questions);
      assert.equal(new Set(drawn.map(({ id }) => id)).size, drawn.length);
      for (const { category } of drawn) assert.ok(set.categories.includes(category), category);
      for (const { kind, questions: asked } of rounds) {
        if (kind === 'round') assert.equal(asked.length, 10);
        else assert.ok(asked.length > 5, `${set.id} has none to spare for a wrong answer`);
      }
    }
  }
});

test('a game recorded before there were sets has none', () => {
  const rounds = pickRounds(bank(), DEFAULT_SETTINGS, seeded(1));
  const created = { type: 'created', seq: 1, at: 1, code: 'TEST', rounds } as const;
  assert.equal(createGame({ ...created, settings: DEFAULT_SETTINGS }).set, null);
});
