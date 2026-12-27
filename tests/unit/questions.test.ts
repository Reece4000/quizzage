import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGame } from '../../game/engine.ts';
import { NotEnoughQuestions, pickRounds, problemWith } from '../../game/pick.ts';
import { DEFAULT_SETTINGS, type Settings, settingsWith } from '../../game/settings.ts';
import { bank, seeded } from './helpers.ts';

test('round, speed round, round, speed round, round; 10 questions, and 5 with 15 to spare', () => {
  const rounds = pickRounds(bank(), DEFAULT_SETTINGS, seeded(1));
  assert.deepEqual(
    rounds.map((round) => [round.kind, round.questions.length]),
    [
      ['round', 10],
      ['speed', 20],
      ['round', 10],
      ['speed', 20],
      ['round', 10],
    ],
  );
});

test('over many games: no repeats, and any question can come at any point', () => {
  const small = bank(60);
  const cameFirst = new Set<string>();
  const cameLast = new Set<string>();
  for (let seed = 0; seed < 1000; seed++) {
    const rounds = pickRounds(small, DEFAULT_SETTINGS, seeded(seed));
    const ids = rounds.flatMap((round) => round.questions.map((q) => q.id));
    assert.equal(new Set(ids).size, ids.length);
    // All 60: 40 that a game needs, and the other 20 shared between the speed rounds.
    assert.deepEqual(rounds.map((round) => round.questions.length), [10, 15, 10, 15, 10]);
    cameFirst.add(ids[0] ?? '');
    cameLast.add(ids.at(-1) ?? '');
  }
  assert.deepEqual([cameFirst.size, cameLast.size], [60, 60]);
});

test('categories are mixed within a round', () => {
  const [round] = pickRounds(bank(200), DEFAULT_SETTINGS, seeded(3));
  const counts = Map.groupBy(round?.questions ?? [], (q) => q.category);
  for (const [category, questions] of counts) {
    assert.ok(questions.length <= 3, `${category} comes up ${questions.length} times in 10`);
  }
});

test('the right answer is still right after the shuffle, and lands in every position', () => {
  const positions = new Set<number>();
  for (let seed = 0; seed < 20; seed++) {
    for (const round of pickRounds(bank(), DEFAULT_SETTINGS, seeded(seed))) {
      for (const q of round.questions) {
        assert.equal(q.choices[q.correct], `${q.id} yes`);
        assert.equal(new Set(q.choices).size, 4);
        assert.equal(q.removes.length, 2);
        assert.ok(!q.removes.includes(q.correct), 'a 50/50 never takes the right answer away');
        positions.add(q.correct);
      }
    }
  }
  assert.deepEqual([...positions].toSorted(), [0, 1, 2, 3]);
});

test('a game recorded when questions had levels and ages is read as it was', () => {
  const rounds = pickRounds(bank(), DEFAULT_SETTINGS, seeded(1)).map(({ kind, questions }) => ({
    kind,
    questions: questions.map((question) => ({ ...question, difficulty: 3 })),
  }));
  const settings: Settings = Object.assign({ speedDifficulties: [1, 2] }, DEFAULT_SETTINGS);
  const game = createGame({ type: 'created', seq: 1, at: 1, code: 'TEST', settings, rounds });
  assert.deepEqual(game.rounds, rounds);
  assert.deepEqual(game.settings, settings);
});

test('a bank too small for a game says so', () => {
  assert.throws(() => pickRounds(bank(39), DEFAULT_SETTINGS, seeded(1)), NotEnoughQuestions);
});

test('a question from the bank is checked', () => {
  const [good] = bank(1);
  assert.equal(problemWith(good), undefined);
  assert.equal(problemWith({ ...good, fact: undefined, source: 'https://example.com' }), undefined);
  const broken: [object, RegExp][] = [
    [{ id: '' }, /"id"/],
    [{ category: 3 }, /"category"/],
    [{ question: '  ' }, /"question"/],
    [{ correct: undefined }, /"correct"/],
    [{ wrong: ['a', 'b'] }, /three/],
    [{ wrong: ['a', 'b', ''] }, /three/],
    [{ wrong: ['a', 'A ', 'b'] }, /the same/],
    [{ correct: 'A', wrong: ['a', 'b', 'c'] }, /the same/],
    [{ fact: 7 }, /"fact"/],
  ];
  for (const [change, says] of broken) {
    assert.match(problemWith({ ...good, ...change }) ?? 'no problem', says);
  }
  assert.match(problemWith('text') ?? '', /object/);
});

test('settings: defaults can be replaced, and a typing mistake is caught', () => {
  assert.equal(settingsWith({}).answerSeconds, 20);
  assert.equal(settingsWith({ answerSeconds: 30 }).answerSeconds, 30);
  assert.throws(() => settingsWith({ anserSeconds: 30 }), /no setting called "anserSeconds"/);
  assert.throws(() => settingsWith({ answerSeconds: 'x' }), /can't be "x"/);
  assert.throws(() => settingsWith({ rounds: [] }), /can't be/);
  assert.throws(() => settingsWith({ rounds: [{ kind: 'round' }] }), /can't be/);
  const rounds = [
    { kind: 'round', name: 'A', scoring: { right: [30], rightAfter: 0, wrong: -5 } },
    { kind: 'speed', name: 'B', jokers: [2, 1] },
  ];
  assert.deepEqual(settingsWith({ rounds }).rounds, rounds);
  assert.throws(() => settingsWith([]), /object/);
});
