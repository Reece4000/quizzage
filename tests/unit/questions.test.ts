import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGame } from '../../game/engine.ts';
import {
  AGES,
  type BankQuestion,
  climb,
  NotEnoughQuestions,
  pickRounds,
  problemWith,
} from '../../game/pick.ts';
import { DEFAULT_SETTINGS, type Settings, settingsWith } from '../../game/settings.ts';
import type { Round } from '../../game/types.ts';
import { loadQuestions } from '../../server/questions.ts';
import { bank, seeded } from './helpers.ts';

/** A bank in which some of the harder questions are for the kids and some for the grandparents. */
const markedBank = (perLevel = 40): BankQuestion[] =>
  bank(perLevel).map((q, i) => {
    const age = q.difficulty > 2 ? AGES[i % 4] : undefined;
    return age ? { ...q, for: age } : q;
  });

/** The difficulties a round should have, in order. The last one starts harder. */
const levelsFor = (round: number, settings = DEFAULT_SETTINGS) =>
  climb(
    settings.questionsPerRound,
    round === settings.rounds.length - 1
      ? settings.lastRoundDifficulties
      : settings.roundDifficulties,
  );

/** How many questions of each ordinary round are for the kids, and for the grandparents. */
const agesIn = (rounds: Round[], from: BankQuestion[]) => {
  const ageOf = new Map(from.map((q) => [q.id, q.for]));
  return rounds
    .filter((round) => round.kind === 'round')
    .map(({ questions }) =>
      AGES.map((age) => questions.filter((q) => ageOf.get(q.id) === age).length),
    );
};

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
    for (const [i, round] of rounds.entries()) {
      const levels = round.questions.map((q) => q.difficulty);
      if (round.kind === 'round') assert.deepEqual(levels, levelsFor(i));
      else {
        assert.deepEqual(levels.slice(0, 5), [1, 1, 1, 2, 2]);
        // 24 easy ones in this bank, less 11 for the rounds and 10 for these, is 1 spare each.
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
    // The spare questions at the end of a speed round come in any order.
    if (round.kind === 'speed') continue;
    const levels = round.questions.map((q) => q.difficulty);
    assert.deepEqual(levels, levels.toSorted());
  }
});

test('the last round has two for the kids and two for the grandparents, others one of each', () => {
  const marked = markedBank();
  for (let seed = 0; seed < 50; seed++) {
    const rounds = pickRounds(marked, DEFAULT_SETTINGS, seeded(seed));
    assert.deepEqual(agesIn(rounds, marked), [[1, 1], [1, 1], [2, 2]]);
    const ids = rounds.flatMap((round) => round.questions.map((q) => q.id));
    assert.equal(new Set(ids).size, ids.length);
    for (const [i, { kind, questions }] of rounds.entries()) {
      if (kind !== 'round') continue;
      assert.deepEqual(questions.map((q) => q.difficulty), levelsFor(i));
    }
  }
});

test('how many for each age is a setting, and 0 turns it off', () => {
  const marked = markedBank();
  const count = (forEachAgeInLastRound: number, forEachAgeInOtherRounds: number) => {
    const settings = settingsWith({ forEachAgeInLastRound, forEachAgeInOtherRounds });
    return agesIn(pickRounds(marked, settings, seeded(1)), marked);
  };
  assert.deepEqual(count(3, 2), [[2, 2], [2, 2], [3, 3]]);
  assert.deepEqual(count(0, 0), [[0, 0], [0, 0], [0, 0]]);
  assert.throws(() => settingsWith({ forEachAgeInLastRound: -1 }), /can't be -1/);
  assert.throws(() => settingsWith({ forEachAgeInOtherRounds: 1.5 }), /can't be 1.5/);
});

test('a short game takes the ones it has room for, and climbs as it would have', () => {
  const marked = markedBank();
  for (let questionsPerRound = 1; questionsPerRound <= 6; questionsPerRound++) {
    const settings: Settings = { ...DEFAULT_SETTINGS, questionsPerRound };
    const roomIn = (round: number) =>
      levelsFor(round, settings).filter((level) => level > 2).length;
    const room = roomIn(0);
    const seen = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const rounds = pickRounds(marked, settings, seeded(seed));
      for (const [i, { kind, questions }] of rounds.entries()) {
        if (kind !== 'round') continue;
        assert.deepEqual(questions.map((q) => q.difficulty), levelsFor(i, settings));
      }
      const ages = agesIn(rounds, marked);
      const totals = ages.map(([kids = 0, grandparents = 0]) => kids + grandparents);
      assert.deepEqual(totals, [Math.min(2, room), Math.min(2, room), Math.min(4, roomIn(4))]);
      seen.add(String(ages[0]));
    }
    if (room === 1) assert.deepEqual([...seen].toSorted(), ['0,1', '1,0'], 'the ages take turns');
  }
});

test('a bank with none for an age, or too few, still makes a game', () => {
  const kidsOnly = markedBank().filter((q) => q.for !== 'grandparents');
  assert.deepEqual(agesIn(pickRounds(kidsOnly, DEFAULT_SETTINGS, seeded(1)), kidsOnly), [
    [1, 0],
    [1, 0],
    [2, 0],
  ]);
  const [first, ...rest] = bank().filter((q) => q.difficulty === 5);
  assert.ok(first);
  const one: BankQuestion[] = [
    { ...first, for: 'kids' },
    ...rest,
    ...bank().filter((q) => q.difficulty !== 5),
  ];
  assert.deepEqual(agesIn(pickRounds(one, DEFAULT_SETTINGS, seeded(1)), one), [
    [0, 0],
    [0, 0],
    [1, 0],
  ]);
});

test('who a question is for stays in the bank: it is not in the game', () => {
  for (const round of pickRounds(markedBank(), DEFAULT_SETTINGS, seeded(1))) {
    for (const question of round.questions) assert.ok(!('for' in question), question.id);
  }
});

test('the real bank has enough for every age, game after game', () => {
  const { questions: real, problems } = loadQuestions(
    new URL('../../questions', import.meta.url).pathname,
  );
  assert.deepEqual(problems, []);
  for (let seed = 0; seed < 30; seed++) {
    const rounds = pickRounds(real, DEFAULT_SETTINGS, seeded(seed));
    assert.deepEqual(agesIn(rounds, real), [[1, 1], [1, 1], [2, 2]]);
  }
});

test('a game recorded before there were ages is read as it was', () => {
  const { forEachAgeInLastRound, forEachAgeInOtherRounds, ...before } = DEFAULT_SETTINGS;
  const rounds = pickRounds(bank(), DEFAULT_SETTINGS, seeded(1));
  const settings = before as Settings;
  const game = createGame({ type: 'created', seq: 1, at: 1, code: 'TEST', settings, rounds });
  assert.deepEqual(game.rounds, rounds);
  assert.deepEqual(
    [game.settings.forEachAgeInLastRound, game.settings.forEachAgeInOtherRounds],
    [forEachAgeInLastRound, forEachAgeInOtherRounds],
  );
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
  assert.deepEqual(climb(10, [2, 3, 4, 5]), [2, 2, 2, 3, 3, 4, 4, 4, 5, 5]);
});

test('a question from the bank is checked', () => {
  const [good] = bank(1);
  assert.equal(problemWith(good), undefined);
  assert.equal(problemWith({ ...good, fact: undefined, source: 'https://example.com' }), undefined);
  for (const age of AGES) assert.equal(problemWith({ ...good, for: age }), undefined);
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
    [{ for: 'teenagers' }, /"for" must be "kids" or "grandparents"/],
    [{ for: null }, /"for"/],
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
