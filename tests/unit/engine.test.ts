import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createGame, step } from '../../game/engine.ts';
import { standings } from '../../game/scoring.ts';
import { DEFAULT_SETTINGS } from '../../game/settings.ts';
import type { CreatedEvent, GameEvent } from '../../game/types.ts';
import { ALL_TO_FIRST, FLAT, hand, ORDERED, rounds, seeded, Table } from './helpers.ts';

const two = () => new Table().join('a', 'b');
const letters = (count: number) => Array.from({ length: count }, (_, i) => `team ${i + 1}`);

// The shape of a game -------------------------------------------------------------------------

test('a game goes from the lobby through each round in turn, and ends with the scores', () => {
  const table = new Table({ questionsPerRound: 2, startingJokers: hand(0, 0, 0, 0) }).join('a');
  const seen: string[] = [];
  while (seen.at(-1) !== table.game.phase.name) {
    seen.push(table.game.phase.name);
    table.next();
  }
  assert.equal(
    seen.join(' '),
    'lobby ' +
      'intro answer reveal answer reveal scores intro countdown speed speedResults ' +
      // Nobody won a joker in the speed round, so there are still none to pick.
      'intro answer reveal answer reveal scores intro countdown speed speedResults ' +
      'intro answer reveal answer reveal final',
  );
});

test('30 questions in 3 rounds of 10, and 2 speed rounds of 5 with 15 to spare', () => {
  assert.deepEqual(
    new Table({ rounds: DEFAULT_SETTINGS.rounds }).game.rounds.map(({ kind, questions }) => [
      kind,
      questions.length,
    ]),
    [
      ['round', 10],
      ['speed', 20],
      ['round', 10],
      ['speed', 20],
      ['round', 10],
    ],
  );
});

test('it cannot start without a team', () => {
  const table = new Table();
  assert.equal(table.next().outcome, 'no-teams');
  table.phase('lobby');
});

test('a double tap on next moves on once', () => {
  const table = two();
  const { step: at } = table.game;
  table.send({ type: 'next', step: at });
  assert.equal(table.send({ type: 'next', step: at }).outcome, 'ignored');
  table.phase('intro');
});

// Teams ---------------------------------------------------------------------------------------

test('a phone is a team of 1 to 3 people', () => {
  const table = new Table();
  const join = (people: number) =>
    table.send({ type: 'joined', team: `${people}`, name: 'x', people, tokenHash: `${people}` })
      .outcome;
  assert.deepEqual([0, 1, 2, 3, 4, 1.5].map(join), [
    'ignored',
    'ok',
    'ok',
    'ok',
    'ignored',
    'ignored',
  ]);
});

test('from 1 to 30 teams: each can play, each is scored, and every place adds up', () => {
  for (let count = 1; count <= 30; count++) {
    const teams = letters(count);
    const table = new Table({ rounds: rounds(ORDERED) }).join(...teams).to('answer');
    for (const team of teams) {
      table.phase('answer');
      assert.equal(table.right(team), 'locked');
    }
    const paid = teams.map((_, i) => [10, 8, 6][i] ?? 5);
    assert.deepEqual(table.gains(), paid, `${count} teams, in the order they answered`);
    assert.equal(new Set(table.game.teams.map((team) => team.name)).size, count);
    table.to('speed');
    for (const team of teams) finish(table, team);
    const { won } = table.phase('speedResults');
    assert.deepEqual(
      teams.map((team) => howMany(won[team])),
      teams.map((_, i) => [5, 4, 3, 2, 1][i] ?? 0),
    );
  }
});

test('two teams with one name can be told apart, and a phone joining twice is one team', () => {
  const table = new Table();
  const join = (team: string, name: string, tokenHash: string) =>
    table.send({ type: 'joined', team, name, people: 1, tokenHash });
  join('t1', 'Tinsel', 'one');
  join('t2', 'tinsel', 'two');
  assert.equal(join('t3', 'Tinsel', 'one').record, false);
  assert.deepEqual(
    table.game.teams.map((team) => team.name),
    ['Tinsel', 'tinsel 2'],
  );
});

test('there is a limit to how many teams fit', () => {
  const table = new Table({ maxTeams: 2 }).join('a', 'b');
  const third = { type: 'joined', team: 'c', name: 'c', people: 1, tokenHash: 'c' } as const;
  assert.equal(table.send(third).outcome, 'full');
  assert.equal(table.game.teams.length, 2);
});

test('a team that is late starts from 0 with a full hand, and can answer at once', () => {
  const table = new Table().join('a').to('answer').join('late');
  table.right('a');
  table.phase('answer');
  assert.deepEqual(table.hand('late'), hand(2, 2, 2, 2));
  assert.equal(table.right('late'), 'locked');
  assert.deepEqual(table.gains(), [10, 10]);
});

// Answering -----------------------------------------------------------------------------------

test('the order answers reach the server is kept, and settles a tie on the clock', () => {
  const table = new Table({ rounds: rounds(ORDERED) }).join('a', 'b', 'c', 'd').to('answer');
  table.wait(100).right('c');
  table.right('a');
  table.wait(5000).wrong('d');
  table.right('b');
  const { answers, results } = table.phase('reveal');
  assert.deepEqual(
    answers.map(({ team, ms }) => [team, ms]),
    [
      ['c', 100],
      ['a', 100],
      ['d', 5100],
      ['b', 5100],
    ],
  );
  assert.deepEqual(table.gains(), [8, 6, 10, -5], 'a wrong answer takes no place in the order');
  assert.deepEqual([results.c?.place, results.a?.place, results.b?.place], [1, 2, 3]);
  assert.equal(results.d?.place, null);
});

test('each round has scoring of its own', () => {
  const table = new Table({
    questionsPerRound: 1,
    startingJokers: hand(0, 0, 0, 0),
    rounds: [FLAT, ORDERED, ALL_TO_FIRST].map((scoring) => ({ kind: 'round', name: '', scoring })),
  }).join('a', 'b', 'c');
  const play = () => {
    table.to('answer').right('b');
    table.right('a');
    table.wrong('c');
    return table.gains();
  };
  assert.deepEqual(play(), [10, 10, 0]);
  table.next();
  assert.deepEqual(play(), [8, 10, -5]);
  table.next();
  assert.deepEqual(play(), [0, 30, 0]);
  assert.deepEqual(table.scores(), [18, 50, -5], 'and a score can be below zero');
});

test('the points of the three rounds in the ticket', () => {
  const { rounds: plan } = DEFAULT_SETTINGS;
  const table = new Table({ rounds: plan }).join('a', 'b', 'c', 'd', 'e', 'f');
  const play = () => {
    table.to('answer');
    for (const team of ['a', 'b', 'c', 'd']) table.right(team);
    table.wrong('e');
    table.timeUp();
    return table.gains();
  };
  assert.deepEqual(play(), [15, 13, 11, 10, 0, 0]);
  table.to('speed').to('intro');
  assert.deepEqual(play(), [15, 10, 5, 0, -5, 0]);
  table.to('speed').to('intro');
  assert.deepEqual(play(), [20, 0, 0, 0, -10, 0]);
  assert.deepEqual(
    plan.map((round) => (round.kind === 'speed' ? round.jokers : null)),
    [null, [5, 4, 3, 2, 1], null, [5, 4, 3, 2, 1], null],
  );
});

test('no answer costs nothing, even in a minus round', () => {
  const table = new Table({ rounds: rounds(ORDERED) }).join('a', 'b').to('answer');
  table.wrong('a');
  table.timeUp();
  assert.deepEqual(table.gains(), [-5, 0]);
  assert.equal(table.phase('reveal').results.b?.right, null);
});

test('the same answer sent twice changes nothing', () => {
  const table = two().to('answer');
  const { q, correct } = table.question('a');
  assert.equal(table.tap('a', correct, { q, tap: 'one' }), 'locked');
  const before = table.game;
  const again = table.send({ type: 'answer', team: 'a', q, choice: correct, tap: 'one' });
  assert.equal(again.outcome, 'locked', 'the phone hears the same as the first time');
  assert.equal(again.seq, before.seq);
  assert.equal(table.game, before);

  // Also when it was the tap that ended the question.
  table.tap('b', correct, { q, tap: 'two' });
  table.phase('reveal');
  const after = table.game;
  assert.equal(table.tap('b', correct, { q, tap: 'two' }), 'locked');
  assert.equal(table.game, after);
});

test('changing your mind is too late: the first answer stays', () => {
  const table = two().to('answer');
  const { correct } = table.question('a');
  table.right('a');
  assert.equal(table.wrong('a'), 'already');
  assert.equal(table.phase('answer').answers[0]?.choice, correct);
});

test('an answer counts until the deadline, not from it', () => {
  const table = two().to('answer');
  const { deadline } = table.phase('answer');
  table.at = deadline - 1;
  assert.equal(table.right('a'), 'locked');
  table.at = deadline;
  assert.equal(table.right('b'), 'late');
  table.timeUp();
  assert.deepEqual(table.gains(), [10, 0]);
});

test('the clock cannot end a phase early, or a later one', () => {
  const table = two().to('answer');
  assert.equal(table.send({ type: 'timeup', step: table.game.step }).outcome, 'ignored');
  table.wait(60_000);
  assert.equal(table.send({ type: 'timeup', step: table.game.step - 1 }).outcome, 'ignored');
  table.phase('answer');
});

test('answers to another question, or that make no sense, are not counted', () => {
  const table = two().to('joker');
  const { q } = table.question('a');
  assert.equal(table.tap('a', 0), 'ignored', 'the question hasn’t been asked');
  table.to('reveal').next();
  table.to('answer');
  assert.equal(table.tap('a', 0, { q }), 'late', 'the one before');
  assert.equal(table.tap('a', 4), 'ignored');
  assert.equal(table.tap('a', -1), 'ignored');
  assert.equal(table.tap('a', 0.5), 'ignored');
  for (const other of ['0.2', '9.9', 'x']) {
    assert.equal(table.tap('a', 0, { q: other }), 'ignored', other);
  }
  assert.equal(table.tap('nobody', 0, { q: '0.1' }), 'ignored');
  assert.equal(table.phase('answer').answers.length, 0);
});

test('a question ends early only when every team that can answer has', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.joker('a', 'block', 'c');
  table.to('answer');
  table.right('a');
  table.right('c');
  table.phase('answer');
  table.right('b');
  table.phase('reveal');
});

test('teams level on points share a place', () => {
  const table = new Table().join('a', 'b', 'c', 'd').to('answer');
  table.right('b');
  table.right('d');
  table.wrong('a');
  table.wrong('c');
  assert.deepEqual(
    standings(table.game.teams).map(({ team, place }) => [team, place]),
    [
      ['b', 1],
      ['d', 1],
      ['a', 3],
      ['c', 3],
    ],
  );
});

// Speed rounds --------------------------------------------------------------------------------

const race = (...teams: string[]) => new Table().join(...teams).to('speed');

const howMany = (won = hand(0, 0, 0, 0)) => won.fifty + won.double + won.thief + won.block;

function finish(table: Table, team: string) {
  for (let i = 0; i < 5; i++) assert.equal(table.right(team), 'right');
}

test('each team goes at its own pace, and the finishing order pays in jokers', () => {
  const table = race('a', 'b', 'c', 'd', 'e', 'f', 'g');
  for (const team of ['c', 'a', 'g', 'b', 'f', 'd', 'e']) {
    table.phase('speed');
    finish(table.wait(10), team);
  }
  const { finished, won } = table.phase('speedResults');
  assert.equal(finished.join(''), 'cagbfde');
  assert.deepEqual(
    finished.map((team) => howMany(won[team])),
    [5, 4, 3, 2, 1, 0, 0],
  );
  assert.deepEqual(table.scores(), [0, 0, 0, 0, 0, 0, 0], 'and not in points');
});

test('jokers won are added to what a team still holds', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.joker('a', 'double');
  table.joker('b', 'thief', 'a');
  table.to('speed');
  finish(table, 'a');
  finish(table, 'b');
  table.timeUp();
  assert.deepEqual(table.hand('a'), hand(3, 3, 3, 3), '2 1 2 2, and 5 more');
  assert.deepEqual(table.hand('b'), hand(3, 3, 3, 2), '2 2 1 2, and 4 more');
  assert.deepEqual(table.hand('c'), hand(2, 2, 2, 2), 'it never finished, and wins none');
});

test('a tie: in the same millisecond, the answer the server took first wins', () => {
  const table = race('a', 'b', 'c');
  for (let i = 0; i < 4; i++) for (const team of ['a', 'b', 'c']) table.right(team);
  // All three are on the last question, and answer at the same time.
  for (const team of ['b', 'c', 'a']) assert.equal(table.right(team), 'right');
  const { finished, runs, won } = table.phase('speedResults');
  assert.equal(runs.a?.ms, runs.b?.ms);
  assert.deepEqual(finished, ['b', 'c', 'a']);
  assert.deepEqual(
    finished.map((team) => howMany(won[team])),
    [5, 4, 3],
    'no place is shared or skipped',
  );
});

test('a wrong answer brings another question at once, and it takes 5 right ones to finish', () => {
  const table = race('a', 'b');
  const first = table.question('a');
  assert.equal(table.wrong('a'), 'wrong');
  assert.notEqual(table.question('a').id, first.id, 'a new question, not the same one again');
  assert.equal(table.right('b'), 'right', 'it holds up no other team');
  table.wait(999);
  assert.equal(table.right('a'), 'wait', 'so that tapping at random is no quicker than reading');
  table.wait(1);
  for (let i = 0; i < 4; i++) table.right('a');
  assert.equal(table.phase('speed').finished.length, 0, '5 answered, 4 of them right');
  assert.equal(table.right('a'), 'right');
  assert.deepEqual(table.phase('speed').finished, ['a']);
  assert.equal(table.tap('a', first.correct, { q: first.q }), 'late', 'there is no going back');
});

test('a team that gets more wrong than there are questions sees them come round again', () => {
  const table = race('a', 'b');
  const { id } = table.question('a');
  const seen = new Set<string>();
  for (let i = 0; i < 20; i++) {
    seen.add(table.question('a').id);
    assert.equal(table.wait(1000).wrong('a'), 'wrong');
  }
  assert.equal(seen.size, 20, '5 and 15 spare');
  assert.equal(table.question('a').id, id);
  table.wait(1000);
  finish(table, 'a');
  assert.deepEqual(table.phase('speed').finished, ['a']);
});

test('a right answer sent twice moves on once', () => {
  const table = race('a', 'b');
  const { q, correct } = table.question('a');
  assert.equal(table.tap('a', correct, { q, tap: 'x' }), 'right');
  assert.equal(table.tap('a', correct, { q, tap: 'x' }), 'right');
  assert.equal(table.tap('a', correct, { q, tap: 'y' }), 'late');
  assert.deepEqual(table.phase('speed').runs.a, { index: 1, right: 1, waitUntil: 0, ms: null });
});

test('a team that arrives during a speed round can still finish it', () => {
  const table = race('a').join('late');
  finish(table, 'a');
  table.phase('speed');
  finish(table, 'late');
  assert.deepEqual(table.phase('speedResults').finished, ['a', 'late']);
});

// The log -------------------------------------------------------------------------------------

/** Plays a whole game at random, badly: late taps, double taps, jokers that can't be played. */
function randomGame(seed: number) {
  const random = seeded(seed);
  const pick = (n: number) => Math.floor(random() * n);
  const table = new Table({ questionsPerRound: 3, rounds: rounds(ORDERED) }, seed);
  const teams = letters(1 + pick(6));
  table.join(...teams);
  for (let i = 0; table.game.phase.name !== 'final'; i++) {
    assert.ok(i < 20_000);
    if (table.game.teams.length === 0) table.join((teams[teams.length] = `new ${i}`));
    table.wait(pick(400));
    const team = teams[pick(teams.length)] ?? '';
    const other = teams[pick(teams.length)] ?? '';
    const { phase } = table.game;
    if (pick(60) === 0) table.join((teams[teams.length] = `late ${i}`));
    if (pick(80) === 0) table.wait(pick(20_000)).send({ type: 'restarted' });
    if (phase.name === 'joker') {
      if (pick(2)) table.joker(team, pick(2) ? 'fifty' : 'double');
      else table.joker(team, pick(2) ? 'thief' : 'block', other);
    } else if (phase.name === 'answer' || (phase.name === 'speed' && !phase.runs[team]?.ms)) {
      table.tap(team, pick(4), { tap: `tap${pick(500)}` });
    }
    if (pick(40) === 0) table.send({ type: 'paused' });
    if (pick(5) === 0) table.send({ type: 'unpaused' });
    if (pick(400) === 0) table.send({ type: 'removed', team });
    const { phase: now, pausedAt } = table.game;
    if (pausedAt === null && 'deadline' in now && table.at >= now.deadline) table.timeUp();
    else if (pick(50) === 0 || !('deadline' in now)) table.next();
  }
  return table;
}

test('a game can be rebuilt from its log, at any point', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const table = randomGame(seed);
    const [created, ...events] = JSON.parse(JSON.stringify(table.log)) as [
      CreatedEvent,
      ...GameEvent[],
    ];
    let game = createGame(created);
    for (const [i, event] of events.entries()) {
      assert.equal(event.seq, i + 2, 'numbered without gaps');
      assert.ok(event.at >= game.at, 'and never back in time');
      const result = step(game, event);
      assert.ok(result.record);
      ({ game } = result);
    }
    assert.deepEqual(game, table.game);
  }
});

// No sitting about ----------------------------------------------------------------------------

test('a screen is over as soon as every team is ready, and not before', () => {
  const table = new Table({ questionsPerRound: 1 }).join('a', 'b').to('intro');
  assert.deepEqual(table.ready('a', 'a'), ['ok', 'ignored'], 'saying so twice is once');
  table.phase('intro');
  table.ready('b');
  table.phase('joker');
  table.joker('a', 'double');
  table.phase('joker');
  table.ready('b');
  table.phase('answer');
  assert.deepEqual(table.ready('a'), ['ignored'], 'a question waits for answers');
  table.right('a');
  table.right('b');
  table.phase('reveal');
  table.ready('b', 'a');
  table.phase('scores');
  table.ready('b', 'a');
  table.phase('intro');
  table.ready('b', 'a');
  table.phase('countdown');
  assert.deepEqual(table.ready('a', 'b'), ['ignored', 'ignored'], 'nobody skips the 3, 2, 1');
  table.timeUp();
  finish(table, 'a');
  finish(table, 'b');
  table.phase('speedResults');
  table.ready('a', 'b');
  table.phase('intro');
});

test('a tap meant for one screen never counts for the next', () => {
  const table = two().to('reveal');
  const { step: before } = table.game;
  table.next();
  assert.equal(table.send({ type: 'ready', team: 'a', step: before }).outcome, 'ignored');
  assert.deepEqual(table.phase('joker').ready, []);
});

test('a team that keeps its jokers can change its mind while there is time', () => {
  const table = two().to('joker');
  table.ready('a');
  assert.equal(table.joker('a', 'thief', 'b'), 'played');
  assert.equal(table.phase('joker').plays.length, 1);
});

test('nobody waits for a team that has left, or while the game is paused', () => {
  const table = new Table().join('a', 'b', 'c').to('reveal');
  table.ready('a');
  table.send({ type: 'paused' });
  assert.deepEqual(table.ready('b'), ['ignored']);
  table.send({ type: 'unpaused' });
  table.ready('b');
  table.send({ type: 'removed', team: 'c' });
  table.phase('joker');
});

// Running by itself ---------------------------------------------------------------------------

test('once started, a game gets to the end with nobody pressing anything', () => {
  const table = two();
  assert.ok(!('deadline' in table.game.phase), 'the lobby waits to be started');
  table.next();
  const stays = new Map<string, number>();
  while (table.game.phase.name !== 'final') {
    const { name } = table.game.phase;
    const { at } = table;
    table.timeUp();
    stays.set(name, (table.at - at) / 1000);
  }
  assert.deepEqual(Object.fromEntries(stays), {
    intro: 8,
    countdown: 3,
    joker: 10,
    answer: 20,
    reveal: 6,
    scores: 8,
    speed: 120,
    speedResults: 8,
  });
});

test('a pause stops the clock, and nothing counts until the game goes on', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.wait(4000).send({ type: 'paused' });
  assert.equal(table.send({ type: 'paused' }).outcome, 'ignored', 'twice is once');
  assert.equal(table.joker('a', 'double'), 'paused');
  table.wait(60_000);
  assert.equal(table.send({ type: 'timeup', step: table.game.step }).outcome, 'ignored');
  table.send({ type: 'unpaused' });
  assert.equal(table.joker('a', 'double'), 'played');
  table.wait(5999);
  assert.equal(table.joker('b', 'double'), 'played', '10 seconds in all, the pause left out');
  assert.equal(table.wait(1).send({ type: 'timeup', step: table.game.step }).outcome, 'ok');

  table.wait(2000).send({ type: 'paused' });
  assert.equal(table.right('a'), 'paused');
  table.wait(5000).send({ type: 'unpaused' });
  table.right('b');
  table.wrong('c');
  assert.equal(table.right('a'), 'locked', 'and the same team can answer after it');
  assert.deepEqual(
    table.phase('reveal').answers.map(({ team, ms }) => [team, ms]),
    [
      ['b', 2000],
      ['c', 2000],
      ['a', 2000],
    ],
  );
});

test('a pause also holds the wait after a wrong answer in a speed round', () => {
  const table = race('a', 'b');
  table.wrong('a');
  table.wait(400).send({ type: 'paused' });
  table.wait(10_000).send({ type: 'unpaused' });
  assert.equal(table.wait(599).right('a'), 'wait');
  assert.equal(table.wait(1).right('a'), 'right');
});

test('moving on by hand ends a pause, and the lobby has no clock to stop', () => {
  const table = two();
  assert.equal(table.send({ type: 'paused' }).outcome, 'ignored');
  table.to('reveal').send({ type: 'paused' });
  table.next();
  assert.equal(table.game.pausedAt, null);
  assert.equal(table.joker('a', 'double'), 'played');
});

test('a restart during a pause leaves it paused', () => {
  const table = two().to('answer');
  table.wait(5000).send({ type: 'paused' });
  table.wait(60_000).send({ type: 'restarted' });
  assert.equal(table.right('a'), 'paused');
  table.wait(1000).send({ type: 'unpaused' });
  assert.equal(table.wait(14_999).right('a'), 'locked');
  assert.equal(table.right('b'), 'locked');
});

// Taking a team out ---------------------------------------------------------------------------

test('a team taken out is gone from the scores, and the rest are not kept waiting', () => {
  const table = new Table().join('a', 'b', 'c').to('joker');
  table.joker('c', 'block', 'a');
  table.joker('b', 'thief', 'c');
  table.to('answer');
  assert.equal(table.right('a'), 'blocked');
  table.right('b');
  table.phase('answer');
  table.send({ type: 'removed', team: 'c' });
  table.phase('answer');
  assert.equal(table.right('a'), 'locked', 'its block goes with it');
  assert.deepEqual(table.gains(), [10, 10]);
  assert.equal(table.send({ type: 'removed', team: 'c' }).outcome, 'ignored');
  assert.equal(table.tap('c', 0, { q: '0.0' }), 'ignored');

  const waiting = new Table().join('a', 'b').to('answer');
  waiting.right('a');
  waiting.send({ type: 'removed', team: 'b' });
  waiting.phase('reveal');
});

test('a team can be taken out of a speed round, and of its results', () => {
  const table = race('a', 'b', 'c');
  finish(table, 'a');
  finish(table, 'b');
  table.send({ type: 'removed', team: 'c' });
  assert.deepEqual(table.phase('speedResults').finished, ['a', 'b']);
  table.send({ type: 'removed', team: 'a' });
  assert.deepEqual(table.phase('speedResults').finished, ['b']);
});

test('with every team gone the game still runs on its clock', () => {
  const table = two().to('joker');
  table.send({ type: 'removed', team: 'a' });
  table.send({ type: 'removed', team: 'b' });
  table.timeUp();
  table.phase('answer');
  table.timeUp();
  table.phase('reveal');
});

// After a restart -----------------------------------------------------------------------------

test('after a restart the countdown carries on where it stopped', () => {
  const table = two().to('answer');
  table.wait(5000).right('a');
  const { deadline } = table.phase('answer');
  table.wait(60_000).send({ type: 'restarted' });
  assert.equal(table.phase('answer').deadline, deadline + 60_000);
  assert.equal(table.wait(14_999).right('b'), 'locked');
  assert.equal(table.phase('reveal').answers[1]?.ms, 19_999);

  const speed = race('a', 'b');
  speed.wrong('a');
  speed.wait(60_000).send({ type: 'restarted' });
  assert.equal(speed.wait(999).right('a'), 'wait');
  assert.equal(speed.wait(1).right('a'), 'right');
});
