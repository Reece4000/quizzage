import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_SETTINGS, type Scoring } from '../../game/settings.ts';
import { categoryName, ordinal, payTable, ruleOf, score, signed } from '../../game/words.ts';

test('each round of a game says its rule in one sentence', () => {
  assert.deepEqual(
    DEFAULT_SETTINGS.rounds.map((plan) => ruleOf(plan, 5)),
    [
      'Every right answer scores, and the quickest scores most.',
      'Answer all 5 questions as fast as you can: the quicker you finish, the more jokers you win.',
      'Only the three quickest right answers score, and a wrong answer loses 5 points.',
      'Answer all 5 questions as fast as you can: the quicker you finish, the more jokers you win.',
      'Only the quickest right answer scores, and a wrong answer loses 10 points.',
    ],
  );
});

test('and the sentence follows the points when they are tuned', () => {
  const rule = (scoring: Scoring) => ruleOf({ kind: 'round', name: '', scoring }, 10);
  assert.equal(rule({ right: [], rightAfter: 10, wrong: 0 }), 'Every right answer scores.');
  assert.equal(
    rule({ right: [12], rightAfter: 10, wrong: -1 }),
    'Every right answer scores, the quickest scores most, and a wrong answer loses 1 point.',
  );
  assert.equal(
    rule({ right: [5, 3], rightAfter: 0, wrong: 0 }),
    'Only the two quickest right answers score.',
  );
});

test('the points, line by line', () => {
  const [first, speed, second] = DEFAULT_SETTINGS.rounds;
  assert.ok(first && speed && second);
  assert.deepEqual(payTable(first), [
    ['1st', 15],
    ['2nd', 13],
    ['3rd', 11],
    ['Other right answers', 10],
    ['Wrong answer', 0],
  ]);
  assert.deepEqual(payTable(speed).slice(0, 2), [
    ['1st', 5],
    ['2nd', 4],
  ]);
  assert.deepEqual(payTable(second).at(-1), ['Wrong answer', -5]);
});

test('small words', () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 60].map(ordinal).join(' '), '1st 2nd 3rd 4th 11th 12th 13th 21st 22nd 60th');
  assert.equal(categoryName('christmas-films'), 'Christmas films');
  assert.deepEqual([15, 0, -5].map(signed), ['+15', '0', '−5']);
  assert.deepEqual([15, 0, -5].map(score), ['15', '0', '−5']);
});
