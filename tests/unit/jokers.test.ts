import assert from 'node:assert/strict';
import { test } from 'node:test';
import { jokersWon } from '../../game/jokers.ts';
import { scoreQuestion } from '../../game/scoring.ts';
import { DEFAULT_SETTINGS } from '../../game/settings.ts';
import { newTeam } from '../../game/teams.ts';
import type { Answer, Play, Team } from '../../game/types.ts';
import { ALL_TO_FIRST, FLAT, hand, ORDERED, rounds, seeded, Table } from './helpers.ts';

/** Three teams picking jokers, in a round where every right answer is 10 unless told otherwise. */
const three = (scoring = FLAT) =>
  new Table({ rounds: rounds(scoring) }).join('a', 'b', 'c').to('joker');

// One at a time -------------------------------------------------------------------------------

test('50/50: two wrong answers go, for that team only, and tapping one does nothing', () => {
  const table = three();
  assert.equal(table.joker('a', 'fifty'), 'played');
  table.to('answer');
  const { removes, correct } = table.question('a');
  assert.ok(!removes.includes(correct));
  assert.equal(table.tap('a', removes[0] ?? -1), 'removed');
  assert.equal(table.tap('b', removes[0] ?? -1), 'locked', 'the others still have all four');
  assert.equal(table.right('a'), 'locked', 'and the team can still answer');
  table.right('c');
  assert.deepEqual(table.gains(), [10, 0, 10]);
});

test('x2: doubles what the team gets', () => {
  const table = three();
  table.joker('a', 'double');
  table.joker('b', 'double');
  table.to('answer');
  table.right('a');
  table.wrong('b');
  table.right('c');
  assert.deepEqual(table.gains(), [20, 0, 10]);
});

test('x2: points for being quick are doubled, and so are points off', () => {
  const table = three(ORDERED);
  table.joker('a', 'double');
  table.joker('b', 'double');
  table.to('answer');
  table.right('c');
  table.right('b');
  table.wrong('a');
  assert.deepEqual(table.gains(), [-10, 16, 10]);
});

test('thief: takes what the target gets on this question, and leaves banked points alone', () => {
  const table = three().to('answer');
  for (const team of ['a', 'b', 'c']) table.right(team);
  table.next();
  table.joker('a', 'thief', 'b');
  table.to('answer');
  for (const team of ['a', 'b', 'c']) table.right(team);
  assert.deepEqual(table.gains(), [20, 0, 10]);
  assert.deepEqual(table.scores(), [30, 10, 20]);
});

test('thief: pays even when the thief is wrong, and nothing when the target is', () => {
  const table = three();
  table.joker('a', 'thief', 'b');
  table.joker('b', 'thief', 'c');
  table.to('answer');
  table.wrong('a');
  table.wrong('b');
  table.right('c');
  assert.deepEqual(table.gains(), [0, 10, 0]);
});

test('thief: in a minus round, stealing from a team that is wrong costs the thief instead', () => {
  const table = three(ORDERED);
  table.joker('a', 'thief', 'b');
  table.to('answer');
  table.right('a');
  table.wrong('b');
  table.right('c');
  assert.deepEqual(table.gains(), [5, 0, 8], '10 for being first, less the 5 it stole');
  assert.equal(table.phase('reveal').results.a?.stolen, -5);
});

test('thief: from the quickest, when the quickest takes it all', () => {
  const table = three(ALL_TO_FIRST);
  table.joker('a', 'thief', 'b');
  table.to('answer');
  table.right('b');
  table.right('a');
  table.right('c');
  assert.deepEqual(table.gains(), [30, 0, 0]);
});

test('block: the target cannot answer, and the question does not wait for it', () => {
  const table = three();
  table.joker('a', 'block', 'b');
  table.to('answer');
  assert.equal(table.right('b'), 'blocked');
  table.right('a');
  table.right('c');
  assert.deepEqual(table.gains(), [10, 0, 10]);
  assert.equal(table.phase('reveal').results.b?.blockedBy, 'a');
});

test('block: nobody can go below zero for a question they couldn’t answer', () => {
  const table = three(ORDERED);
  table.joker('a', 'block', 'b');
  table.to('answer');
  table.wrong('b');
  table.right('c');
  table.right('a');
  assert.deepEqual(table.gains(), [8, 0, 10], 'and a blocked tap takes no place in the order');
});

// Jokers that meet ----------------------------------------------------------------------------

test('thief on an x2 team takes the doubled points', () => {
  const table = three();
  table.joker('b', 'double');
  table.joker('a', 'thief', 'b');
  table.to('answer');
  for (const team of ['a', 'b', 'c']) table.right(team);
  assert.deepEqual(table.gains(), [30, 0, 10]);
});

test('thief on an x2 team that is wrong in a minus round takes the doubled loss', () => {
  const table = three(ORDERED);
  table.joker('b', 'double');
  table.joker('a', 'thief', 'b');
  table.to('answer');
  table.wrong('a');
  table.wrong('b');
  table.right('c');
  assert.deepEqual(table.gains(), [-15, 0, 10]);
});

test('block and thief on the same team: there is nothing to steal, and both are spent', () => {
  const table = three(ORDERED);
  assert.equal(table.joker('a', 'block', 'b'), 'played');
  assert.equal(table.joker('c', 'thief', 'b'), 'played');
  table.to('answer');
  table.right('a');
  table.right('c');
  assert.deepEqual(table.gains(), [10, 0, 8]);
  assert.deepEqual(table.hand('a'), hand(2, 2, 2, 1));
  assert.deepEqual(table.hand('c'), hand(2, 2, 1, 2));
});

test('block on an x2 team: the x2 is wasted', () => {
  const table = three();
  table.joker('b', 'double');
  table.joker('a', 'block', 'b');
  table.to('answer');
  table.right('a');
  table.right('c');
  assert.deepEqual(table.gains(), [10, 0, 10]);
  assert.deepEqual(table.hand('b'), hand(2, 1, 2, 2));
});

test('a blocked thief still steals', () => {
  const table = three();
  table.joker('a', 'thief', 'c');
  table.joker('b', 'block', 'a');
  table.to('answer');
  table.right('b');
  table.right('c');
  assert.deepEqual(table.gains(), [10, 10, 0]);
});

test('two thieves on each other swap what they got', () => {
  const table = three(ORDERED);
  table.joker('a', 'thief', 'b');
  table.joker('b', 'thief', 'a');
  table.to('answer');
  table.right('a');
  table.wrong('b');
  table.right('c');
  assert.deepEqual(table.gains(), [-5, 10, 8]);
});

test('a thief who is robbed loses their own answer, not what they stole', () => {
  const table = three();
  table.joker('a', 'thief', 'b');
  table.joker('b', 'thief', 'c');
  table.to('answer');
  for (const team of ['a', 'b', 'c']) table.right(team);
  assert.deepEqual(table.gains(), [20, 10, 0]);
});

test('whatever is played, stealing moves points and never makes or loses any', () => {
  const random = seeded(99);
  const pick = (n: number) => Math.floor(random() * n);
  for (let i = 0; i < 3000; i++) {
    const teams: Team[] = [];
    for (let n = 2 + pick(6); n > 0; n--) {
      const joining = { id: `t${n}`, name: `t${n}`, people: 1, tokenHash: '' };
      teams.push(newTeam(teams, joining, DEFAULT_SETTINGS));
    }
    const plays: Play[] = [];
    for (const { id: team } of teams) {
      const joker = (['double', 'thief', 'block', undefined] as const)[pick(4)];
      const target = teams[pick(teams.length)]?.id ?? '';
      if (joker === 'double') plays.push({ team, joker });
      else if (joker && target !== team && !plays.some((p) => p.joker === joker && p.target === target)) {
        plays.push({ team, joker, target });
      }
    }
    const answers: Answer[] = teams
      .filter(({ id }) => !plays.some((p) => p.joker === 'block' && p.target === id))
      .map(({ id }, seq) => ({ team: id, choice: pick(2), seq, ms: 0 }));
    const scoring = [FLAT, ORDERED, ALL_TO_FIRST][pick(3)] ?? FLAT;
    const results = scoreQuestion(teams, plays, answers, 0, scoring, DEFAULT_SETTINGS);
    const total = (of: 'earned' | 'gained') =>
      Object.values(results).reduce((sum, result) => sum + result[of], 0);
    assert.equal(total('gained'), total('earned'));
  }
});

// Playing them --------------------------------------------------------------------------------

test('a team starts with 2 of each, plays one per question, and a played joker is spent', () => {
  const table = three();
  assert.deepEqual(table.hand('a'), hand(2, 2, 2, 2));
  assert.equal(table.joker('a', 'double'), 'played');
  assert.equal(table.joker('a', 'fifty'), 'already');
  assert.deepEqual(table.hand('a'), hand(2, 1, 2, 2));
  table.to('reveal').next();
  assert.equal(table.joker('a', 'double'), 'played');
  table.to('reveal').next();
  assert.equal(table.joker('a', 'double'), 'spent');
  assert.equal(table.joker('a', 'fifty'), 'played');
});

test('the same joker sent twice is played once', () => {
  const table = three();
  assert.equal(table.joker('a', 'thief', 'b'), 'played');
  const before = table.game;
  assert.equal(table.joker('a', 'thief', 'b'), 'played');
  assert.equal(table.game, before);
});

test('one thief and one block per target: first come, first served', () => {
  const table = new Table().join('a', 'b', 'c', 'd').to('joker');
  assert.equal(table.joker('a', 'thief', 'd'), 'played');
  assert.equal(table.joker('b', 'thief', 'd'), 'taken');
  assert.equal(table.joker('b', 'block', 'd'), 'played', 'a block is another matter');
  assert.equal(table.joker('c', 'block', 'd'), 'taken');
  assert.deepEqual(table.hand('c'), hand(2, 2, 2, 2), 'and the one refused keeps it');
  assert.equal(table.joker('c', 'block', 'a'), 'played');
});

test('a thief needs another team to rob', () => {
  const table = three();
  assert.equal(table.joker('a', 'thief'), 'no-target');
  assert.equal(table.joker('a', 'thief', 'a'), 'no-target', 'not your own');
  assert.equal(table.joker('a', 'block', 'nobody'), 'no-target');
  assert.equal(table.joker('a', 'double', 'b'), 'no-target', 'an x2 has none');
});

test('jokers only count while they are being picked', () => {
  const table = three();
  table.at = table.phase('joker').deadline;
  assert.equal(table.joker('a', 'double'), 'too-late', 'on the dot is too late');
  table.timeUp();
  assert.equal(table.joker('a', 'double'), 'too-late');
  assert.deepEqual(table.hand('a'), hand(2, 2, 2, 2));
});

test('picking ends early when nobody can play any more, and is skipped when all are spent', () => {
  const table = new Table({ startingJokers: hand(0, 1, 0, 0) }).join('a', 'b').to('joker');
  table.joker('a', 'double');
  table.phase('joker');
  table.joker('b', 'double');
  table.phase('answer');
  table.to('reveal').next();
  table.phase('answer');
});

test('a team on its own has nobody to rob or block, so it is not waited for', () => {
  const table = new Table({ startingJokers: hand(0, 0, 2, 2) }).join('a').to('intro');
  table.next();
  table.phase('answer');
});

test('when every team is blocked, the question is over at once', () => {
  const table = new Table().join('a', 'b').to('joker');
  table.joker('a', 'block', 'b');
  table.joker('b', 'block', 'a');
  table.phase('reveal');
  assert.deepEqual(table.gains(), [0, 0]);
});

// Winning more --------------------------------------------------------------------------------

test('jokers won go to the kinds a team has fewest of', () => {
  assert.deepEqual(jokersWon(hand(0, 0, 0, 0), 5), hand(2, 1, 1, 1));
  assert.deepEqual(jokersWon(hand(2, 0, 1, 2), 5), hand(1, 3, 1, 0), 'making 3 3 2 2');
  assert.deepEqual(jokersWon(hand(0, 5, 5, 5), 3), hand(3, 0, 0, 0));
  assert.deepEqual(jokersWon(hand(1, 1, 1, 1), 0), hand(0, 0, 0, 0));
});
