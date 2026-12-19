import assert from 'node:assert/strict';
import { test } from 'node:test';
import { climb, NotEnoughQuestions, pickRounds, problemWith } from '../../game/pick.ts';
import { DEFAULT_SETTINGS, settingsWith } from '../../game/settings.ts';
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

test('over many games: no repeats, each round rises, speed rounds are easy', () => {
  for (let seed = 0; seed < 50; seed++) {
    const rounds = pickRounds(bank(12), DEFAULT_SETTINGS, seeded(seed));
    const ids = rounds.flatMap((round) => round.questions.map((q) => q.id));
    assert.equal(new Set(ids).size, ids.length);
    for (const round of rounds) {
      const levels = round.questions.map((q) => q.difficulty);
      if (round.kind === 'round') assert.deepEqual(levels, [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
      else {
        assert.deepEqual(levels.slice(0, 5), [1, 1, 1, 2, 2]);
        // 24 easy ones in this bank, less 12 for the rounds and 10 for these, is 1 spare each.
        assert.equal(levels.length, 6);
        assert.ok(levels.every((level) => level <= 2));
      }
    }
  }
});

test('categories are mixed within a round', () => {
  const [round] = pickRounds(bank(40), DEFAULT_SETTINGS, seeded(3));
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

test('a difficulty that runs short borrows from the nearest, and the round still rises', () => {
  const thin = bank(12).filter((q) => q.difficulty !== 4 || q.id.endsWith('-0'));
  for (const round of pickRounds(thin, DEFAULT_SETTINGS, seeded(1))) {
    const levels = round.questions.map((q) => q.difficulty);
    assert.deepEqual(levels, levels.toSorted());
  }
});

test('a bank too small for a game says so', () => {
  assert.throws(() => pickRounds(bank(2), DEFAULT_SETTINGS, seeded(1)), NotEnoughQuestions);
  const noEasy = bank(30).filter((q) => q.difficulty > 2);
  assert.throws(() => pickRounds(noEasy, DEFAULT_SETTINGS, seeded(1)), /difficulty 1 or 2/);
});

test('climb', () => {
  assert.deepEqual(climb(10, [1, 2, 3, 4, 5]), [1, 1, 2, 2, 3, 3, 4, 4, 5, 5]);
  assert.deepEqual(climb(5, [2, 1]), [1, 1, 1, 2, 2]);
  assert.deepEqual(climb(3, [1, 2, 3, 4, 5]), [1, 2, 4]);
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
    [{ difficulty: 6 }, /1 to 5/],
    [{ difficulty: 1.5 }, /1 to 5/],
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
